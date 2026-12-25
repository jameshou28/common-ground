import type { Metadata } from "next";
import Link from "next/link";
import { CHECK_SITES, siteHref } from "@/lib/sites";
import v from "../../../public/data/validation.json";

export const metadata: Metadata = { title: "How we know" };

// every measured figure on this page is read from public/data/validation.json, written from the training and diagnostics runs

// share of the known sites that land near the top, out of 100
function Found({ title, chance, now }: { title: string; chance: number; now: number }) {
  const rows = [
    { name: "Our model", value: now, ours: true },
    { name: "Random order", value: chance },
  ];
  return (
    <div>
      <h3 className="text-xs font-semibold">{title}</h3>
      <ul className="mt-2 space-y-1.5 text-xs">
        {rows.map((row) => (
          <li key={row.name} className="grid grid-cols-[110px_minmax(0,1fr)_2.5rem] items-center gap-2">
            <span className={row.ours ? "font-semibold" : "text-text-2"}>{row.name}</span>
            <span className="h-2 bg-raised">
              <i className={`block h-full ${row.ours ? "bg-brand" : "bg-text-2"}`} style={{ width: `${row.value}%` }} />
            </span>
            <span className={`text-right ${row.ours ? "font-semibold" : "text-text-2"}`}>{row.value}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// two blocks' slopes as quantile curves (made-up values); the shaded gap between them is the 1-d wasserstein distance
function WassersteinFigure() {
  const a = [2, 3, 4, 5, 6.5, 8, 10, 13, 18];
  const b = [1, 1.5, 2.5, 3.5, 4.5, 6, 7.5, 9.5, 12];
  const pts = (q: number[]) => q.map((val, i) => `${30 + i * 40},${150 - val * 7}`);
  return (
    <figure className="my-5">
      <svg viewBox="0 0 380 170" className="h-auto w-full" role="img" aria-label="Two quantile curves with the gap between them shaded">
        <polygon points={[...pts(a), ...pts(b).reverse()].join(" ")} className="fill-brand/20" />
        <polyline points={pts(a).join(" ")} fill="none" className="stroke-brand" strokeWidth="1.25" />
        <polyline points={pts(b).join(" ")} fill="none" className="stroke-text-2" strokeWidth="1.25" strokeDasharray="5 4" />
        <path d="M30,10V150H350" fill="none" className="stroke-line" />
        <text x="190" y="166" textAnchor="middle" className="fill-text-2 text-[10px] sm:text-[7px]">
          the block&apos;s 64 cells, flattest to steepest
        </text>
        <text x="12" y="80" textAnchor="middle" transform="rotate(-90 12 80)" className="fill-text-2 text-[10px] sm:text-[7px]">
          slope
        </text>
        <text x="296" y="48" textAnchor="end" className="fill-brand text-[10px] sm:text-[7px]">
          Earth block
        </text>
        <text x="296" y="112" className="fill-text-2 text-[10px] sm:text-[7px]">
          Moon block
        </text>
      </svg>
      <figcaption className="mt-2 text-xs text-text-2">An illustration using slope. The shaded area is the Wasserstein distance between the two blocks.</figcaption>
    </figure>
  );
}

const TILE = Object.fromEntries(CHECK_SITES.map((s) => [s.id, s.tileId]));

export default function Page() {
  const { training, finding_sites: found, separation } = v;
  const median = found.rows[found.rows.length - 1].value;
  return (
    <main className="relative flex-1 overflow-y-auto p-6 max-md:p-4">
      <article className="mx-auto max-w-2xl [&_h2]:mt-10 [&_h2]:text-base [&_h2]:font-semibold [&_section>p]:mt-2 [&_section>p]:text-text-2">
        <h1 className="text-xl leading-tight font-semibold">Does the score mean anything?</h1>
        <p className="mt-2 text-text-2">
          Researchers already use certain places on Earth to stand in for the Moon and Mars. If our score works, it should pick those places out of ordinary land without being told where they
          are. So we hid them and checked.
        </p>

        <section>
          <h2>Finding the hidden sites</h2>
          <p>
            We took {training.verified_sites} known sites and {training.random_land.toLocaleString()} random pieces of land, and held back a fifth of the map at a time. The model trained on the
            rest, then scored the part it hadn&apos;t seen. The typical known site came out in the top {median}% of land.
          </p>
          <div className="my-5 grid gap-6 sm:grid-cols-2">
            <Found title="Known sites in the top 10% of land" chance={10} now={found.top10.v3} />
            <Found title="Known sites in the top 25% of land" chance={25} now={found.top25.v3} />
          </div>
          <p>
            Ruggedness is a big part of it. The known sites have about 214 m of relief in a 4 km block, against 48 m for ordinary land.
          </p>
          <p>
            On the 0 to 100 score, the typical known site gets {separation.sites.p50} and the typical piece of land gets {separation.land.p50}.
          </p>
        </section>

        <section>
          <h2>Nine places we ranked beforehand</h2>
          <p>
            Before scoring anything, we wrote down how nine places should rank, from Dutch farmland up to the McMurdo Dry Valleys. The model gets the order mostly right, with a rank correlation of{" "}
            {v.check_sites.spearman} where 1 would be a perfect match.
          </p>
          <div className="my-5 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-text-2">
                <tr className="border-b border-line">
                  <th className="py-2 pr-3 font-medium">Place</th>
                  <th className="px-3 py-2 font-medium">Expected</th>
                  <th className="px-3 py-2 text-right font-medium">Terrain</th>
                  <th className="px-3 py-2 text-right font-medium">Surface</th>
                  <th className="py-2 pl-3 text-right font-medium">Overall</th>
                </tr>
              </thead>
              <tbody>
                {v.check_sites.rows.map((row) => (
                  <tr key={row.id} className="relative border-b border-line last:border-0 hover:bg-hover">
                    <td className="py-1.5 pr-3">
                      {/* the link's ::after covers the row, so the whole row is clickable */}
                      <Link href={siteHref(TILE[row.id])} className="underline decoration-line underline-offset-2 after:absolute after:inset-0 hover:text-brand">
                        {row.name}
                      </Link>
                    </td>
                    <td className="px-3 py-1.5 text-text-2">{row.expected}</td>
                    <td className="px-3 py-1.5 text-right text-text-2">{row.terrain}</td>
                    <td className="px-3 py-1.5 text-right text-text-2">{row.surface}</td>
                    <td className="py-1.5 pl-3 text-right font-semibold">{row.overall}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            Click a place to see it on the globe. Its score there won&apos;t match the table exactly: these are test scores from models that hadn&apos;t seen the area, and some were taken at a
            different spot.
          </p>
          <p>
            We also keep a list of {v.negative_set.places} places that should never do well, like Manhattan, Iowa cornfields and the Congo rainforest. {v.negative_set.in_top_quarter || "None"} of them
            reach the top quarter of Earth&apos;s land.
          </p>
        </section>

        <section>
          <h2>How a score is made</h2>
          <p>
            We cut a 4 km block of ground, and the 32 km around it, into 64 cells each and measure things like slope and roughness. Those measurements are compared with{" "}
            {training.library_blocks.toLocaleString()} blocks from the Moon and Mars to find the closest matches. A second model, the one trained on known sites, judges how good the terrain is.
          </p>
          <p>
            Land cover makes up the smaller part of the score. Bare ground helps, while crops and buildings count against a place.
          </p>
        </section>

        <section>
          <h2>Comparing two pieces of ground</h2>
          <p>
            Two blocks can be the same kind of terrain with their hills in different places, so comparing them pixel by pixel doesn&apos;t work. We line up each block&apos;s 64 cells from lowest to
            highest on one measurement and look at the gap between the two curves. That gap is the Wasserstein distance, also called the earth mover&apos;s distance: how much you&apos;d have to
            move, and how far, to turn one block into the other.
          </p>
          <WassersteinFigure />
          <p>
            Doing that in full against every library block would be slow, so each block also carries a 32-number summary that approximates it. That gets us the closest 100 in milliseconds. For
            those, we pair up the 64 cells one-to-one (optimal transport, using the Hungarian algorithm), and a small trained model turns the leftover mismatch into a similarity. More mismatch
            can never raise the score.
          </p>
        </section>

        <section>
          <h2>Limits</h2>
          <ul className="mt-2 list-disc space-y-2 pl-5 text-text-2">
            <li>Earth is scored from 30 m elevation data. Boulders and small craters don&apos;t show up, and tree canopy makes the ground look rougher than it is.</li>
            <li>Many of the known sites are in the US Southwest, Iceland and Hawaii, so the model leans towards places like those.</li>
            <li>Nowhere on Earth has the right gravity. The Moon has about 1/6 of ours and Mars about 3/8.</li>
          </ul>
        </section>

        <p className="mt-10 text-xs text-text-2">
          The raw figures are in{" "}
          <a href="/data/validation.json" className="text-brand">
            validation.json
          </a>
          .
        </p>
      </article>
    </main>
  );
}
