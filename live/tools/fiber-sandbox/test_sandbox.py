"""Offline checks. No sockets, node processes, Docker or transfers."""

import unittest
from unittest.mock import patch

import sandbox as app

HASH = "0x" + "0" * 64
INVOICE = {
    "payment_hash": HASH,
    "amount": hex(app.SHANNONS),
    "description": "Fanfold",
    "currency": "Fibd",
    "hash_algorithm": "sha256",
    "expiry": "0xe10",
}


def call(method, *params):
    return app.receiver_call(
        {"jsonrpc": "2.0", "id": 1, "method": method, "params": list(params)}
    )


class ReceiverTests(unittest.TestCase):
    @patch.object(
        app.net,
        "rpc",
        return_value={
            "invoice_address": "fibd",
            "invoice": {},
            "status": "Open",
            "extra": "private",
        },
    )
    def test_allowed_calls_only_reach_receiver(self, rpc):
        for method, params in [
            ("new_invoice", INVOICE),
            ("new_invoice", {**INVOICE, "amount": hex(100 * app.SHANNONS)}),
            ("get_invoice", {"payment_hash": HASH}),
            ("cancel_invoice", {"payment_hash": HASH}),
            ("settle_invoice", {"payment_hash": HASH, "payment_preimage": HASH}),
        ]:
            with self.subTest(method=method):
                result = call(method, params)
                rpc.assert_called_with(2, method, params)
                self.assertNotIn("extra", result["result"])

    @patch.object(app.net, "rpc")
    def test_node_info_exposes_only_public_pins(self, rpc):
        public = {"version": "0.10.1", "pubkey": "receiver", "chain_hash": HASH}
        rpc.return_value = {**public, "peers": ["hidden"]}
        self.assertEqual(call("node_info")["result"], public)
        rpc.assert_called_once_with(2, "node_info")

    @patch.object(app.net, "rpc")
    def test_no_payer_or_arbitrary_method(self, rpc):
        for method in [
            "send_payment",
            "get_payment",
            "open_channel",
            "list_peers",
            "generate_block",
            "node_info",
        ]:
            with self.assertRaises(app.SandboxError):
                call(method, {"payment_hash": HASH})
        rpc.assert_not_called()

    @patch.object(app.net, "rpc")
    def test_only_integer_native_devnet_amounts(self, rpc):
        for changes in [
            {"currency": "Fibb"},
            {"amount": "0x0"},
            {"amount": hex(app.SHANNONS + 1)},
            {"amount": hex(101 * app.SHANNONS)},
            {"amount": "0x-1"},
            {"hash_algorithm": "ckb_hash"},
            {"udt_script": {}},
            {"expiry": "0x1"},
            {"payment_preimage": HASH},
        ]:
            with self.assertRaises(app.SandboxError):
                call("new_invoice", {**INVOICE, **changes})
        rpc.assert_not_called()

    @patch.object(app.net, "rpc")
    def test_outage_is_distinct_from_confirmed_absence(self, rpc):
        rpc.side_effect = RuntimeError(
            f"{app.net.SERVICES[2]} get_invoice: invoice not found"
        )
        missing = call("get_invoice", {"payment_hash": HASH})
        self.assertEqual(missing["error"]["message"], "invoice not found")
        rpc.side_effect = TimeoutError()
        with self.assertRaises(TimeoutError):
            call("get_invoice", {"payment_hash": HASH})

    @patch.object(app, "verify")
    @patch.object(app.net, "rpc")
    def test_console_requires_matching_open_invoice(self, rpc, _verify):
        invoice = {
            "currency": "Fibd",
            "amount": hex(app.SHANNONS),
            "data": {"payment_hash": HASH, "attrs": [{"hash_algorithm": "sha256"}]},
        }
        address = "fibd" + "a" * 20
        for changes in [{}, {"status": "Received"}, {"invoice_address": "different"}]:
            rpc.side_effect = [
                {"invoice": invoice},
                {
                    "invoice": invoice,
                    "status": "Open",
                    "invoice_address": address,
                    **changes,
                },
            ]
            if changes:
                with self.assertRaises(app.SandboxError):
                    app.inspect_invoice(address)
            else:
                self.assertEqual(app.inspect_invoice(address), (HASH, 1))
        self.assertTrue(
            all(
                c.args[1] in ("parse_invoice", "get_invoice")
                for c in rpc.call_args_list
            )
        )
