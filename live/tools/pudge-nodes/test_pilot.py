"""Contract checks with fixture responses only. No nodes, wallets or transfers."""

import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import pilot

RECEIVER = "03" + "57" * 32
PAYER = "02" + "45" * 32
HASH = "0x" + "c1" * 32
ADDR = "fibt1" + "q" * 60
CHANNEL = {
    "channel_id": HASH,
    "channel_outpoint": HASH + "00000000",
    "is_public": False,
    "state": {"state_name": "ChannelReady"},
    "enabled": True,
    "local_balance": hex(pilot.CKB * 4),
    "remote_balance": hex(pilot.CKB * 2),
}
ATTRS = [
    {"payee_public_key": RECEIVER},
    {"hash_algorithm": "sha256"},
    {"description": "Fanfold"},
]
INVOICE = {
    "currency": "Fibt",
    "amount": hex(pilot.CKB),
    "data": {"payment_hash": HASH, "attrs": ATTRS},
}


def bill(invoice=INVOICE):
    return {"invoice_address": ADDR, "status": "Open", "invoice": invoice}


class TestPudge(unittest.TestCase):
    def test_identity(self):
        info = {
            "pubkey": RECEIVER,
            "chain_hash": pilot.PUDGE,
            "version": "0.10.1",
            "default_funding_lock_script": {"args": "0x" + "01" * 20},
            "auto_accept_channel_ckb_funding_amount": "0x0",
        }
        self.assertEqual(pilot.identity(info)["node"], RECEIVER)
        for override in (
            {"chain_hash": HASH},
            {"version": "0.9.0"},
            {"auto_accept_channel_ckb_funding_amount": "0x1"},
        ):
            with self.assertRaises(pilot.Stop):
                pilot.identity({**info, **override})
        with (
            patch.object(pilot, "rpc", return_value=info),
            self.assertRaises(pilot.Stop),
        ):
            pilot.pair()

    def test_cross_check_both_sides(self):
        self.assertEqual(pilot.available([CHANNEL], [CHANNEL]), 2 * pilot.CKB)
        for change in (
            {"channel_id": "other"},
            {"channel_outpoint": None},
            {"enabled": False},
            {"is_public": True},
            {"funding_udt_type_script": {"type": "custom"}},
            {"state": {"state_name": "AwaitingChannelReady"}},
        ):
            with self.assertRaises(pilot.Stop):
                pilot.available([CHANNEL], [{**CHANNEL, **change}])

    def test_invoice_binding(self):
        self.assertEqual(pilot.validate(INVOICE, bill(), ADDR, RECEIVER), 1)
        for change in (
            {"amount": "0x1"},
            {"amount": hex(101 * pilot.CKB)},
            {"currency": "Fibd"},
            {"currency": "Fibb"},
            {"data": {"attrs": ATTRS + [{"udt_script": "other"}]}},
        ):
            altered = {**INVOICE, **change}
            with self.assertRaises(pilot.Stop):
                pilot.validate(altered, bill(altered), ADDR, RECEIVER)
        for change in (
            {"invoice_address": "other"},
            {"status": "Received"},
            {"invoice": {}},
        ):
            with self.assertRaises(pilot.Stop):
                pilot.validate(INVOICE, {**bill(), **change}, ADDR, RECEIVER)
        with self.assertRaises(pilot.Stop):
            pilot.validate(INVOICE, bill(), ADDR, PAYER)

    def test_open_confirms_before_both_sides_and_cannot_repeat(self):
        pending = []
        calls = []

        def fixture(role, method, params):
            if method == "list_channels":
                return {"channels": pending}
            calls.append((role, method, params["funding_amount"]))
            if method == "open_channel":
                self.assertFalse(params["public"])
                pending.append(
                    {"pubkey": PAYER, "channel_id": HASH, "is_acceptor": True}
                )
                return {"temporary_channel_id": HASH}
            self.assertEqual(params["temporary_channel_id"], HASH)
            return {"channel_id": HASH}

        with (
            tempfile.TemporaryDirectory() as work,
            patch.object(pilot, "rpc", fixture),
            patch.object(pilot, "linked", return_value=True),
            patch.object(pilot, "approve") as approve,
            patch("builtins.print"),
        ):
            pilot.open_channel(Path(work), PAYER, RECEIVER)
            self.assertEqual(
                calls,
                [
                    ("payer", "open_channel", hex(499 * pilot.CKB)),
                    ("receiver", "accept_channel", hex(250 * pilot.CKB)),
                ],
            )
            approve.assert_called_once_with("OPEN PUDGE")
            pending.clear()
            with self.assertRaises(pilot.Stop):
                pilot.open_channel(Path(work), PAYER, RECEIVER)
            self.assertEqual(len(calls), 2)

    def test_send_only_once_even_after_timeout(self):
        events = []

        def fixture(role, method, params):
            if method == "parse_invoice":
                return {"invoice": INVOICE}
            if method == "get_invoice":
                self.assertEqual(role, "receiver")
                return bill()
            self.assertEqual((role, method), ("payer", "send_payment"))
            self.assertEqual(params["max_fee_amount"], "0x0")
            if params.get("dry_run"):
                events.append("quote")
                return {"fee": "0x0", "payment_hash": HASH}
            events.append("send")
            raise TimeoutError

        with (
            tempfile.TemporaryDirectory() as work,
            patch.object(pilot, "rpc", fixture),
            patch.object(pilot, "linked", return_value=True),
            patch.object(pilot, "channels", return_value=[CHANNEL]),
            patch("sys.stdin.isatty", return_value=True),
            patch("sys.stderr.isatty", return_value=True),
            patch("getpass.getpass", return_value=ADDR),
            patch.object(pilot, "approve", side_effect=events.append),
            patch("builtins.print"),
        ):
            with self.assertRaises(TimeoutError):
                pilot.pay(Path(work), PAYER, RECEIVER)
            self.assertEqual(events, ["quote", "PAY 1", "send"])
            with self.assertRaises(pilot.Stop):
                pilot.pay(Path(work), PAYER, RECEIVER)
            self.assertEqual(events.count("send"), 1)
