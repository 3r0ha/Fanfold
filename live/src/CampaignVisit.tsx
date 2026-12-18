import { useEffect, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { api } from "./document";

type Destination = { brand: string; title: string; destination: string };
export function CampaignVisit({ id }: { id: string }) {
  const path = "partners/visits/" + id;
  const [info, load] = useState<Destination | null>();
  const [pressed, mark] = useState(false);
  useEffect(() => {
    let active = true;
    api<Destination>(path)
      .then((value) => {
        const url = new URL(value.destination);
        if (url.protocol !== "https:" || url.username || url.password)
          throw Error();
        if (active) load(value);
      })
      .catch(() => {
        if (active) load(null);
      });
    return () => {
      active = false;
    };
  }, [path]);
  if (!info)
    return (
      <main className="pm-market">
        <section className="pm-join pm-stack">
          {info === null ? (
            <>
              <h1>This link has expired or is unavailable.</h1>
              <a className="pm-link" href="#home">
                Open Fanfold
              </a>
            </>
          ) : (
            <p role="status">Checking campaign link…</p>
          )}
        </section>
      </main>
    );
  return (
    <main className="pm-market">
      <section className="pm-join pm-stack">
        <h1>{info.title}</h1>
        <p>
          {info.brand} supplied this link. You’re leaving Fanfold for an
          external site.
        </p>
        <a
          className="pm-primary"
          target="_blank"
          rel="noopener noreferrer"
          href={info.destination}
          onClick={() => {
            if (!pressed) {
              mark(true);
              void api(path, {}).catch(() => {});
            }
          }}
        >
          Visit {new URL(info.destination).hostname}{" "}
          <ArrowUpRight size={17} aria-hidden />
        </a>
        <small>
          Fanfold counts button clicks for this campaign. Repeat clicks may be
          included.
        </small>
      </section>
    </main>
  );
}
