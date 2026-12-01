// The data-sources credit (P8). FatSecret's Basic tier *requires* attribution;
// USDA asks for courtesy credit; Open Food Facts is ODbL (runtime queries carry
// no share-alike duty — only redistribution would). Kept as one quiet block so
// the app tells the truth about where a food row came from.

export function DataSourcesNote(): React.ReactElement {
  return (
    <section className="mt-6 rounded-xl border border-line bg-card px-3 py-2.5">
      <h2 className="text-xs font-semibold tracking-wide text-ink-soft uppercase">Data sources</h2>
      <p className="mt-1.5 text-xs text-ink-soft">
        Food data comes from three live sources, queried at search time, plus one digested offline
        layer of public-domain USDA data:
      </p>
      <ul className="mt-1.5 flex flex-col gap-1 text-xs text-ink-soft">
        <li>
          <span className="font-medium text-ink">USDA FoodData Central</span> — public-domain lab
          and label data (courtesy credit; a free data.gov key enables it).
        </li>
        <li>
          <span className="font-medium text-ink">Open Food Facts</span> — community product data
          under the ODbL, fetched live and never redistributed.
        </li>
        <li>
          <span className="font-medium text-ink">fatsecret</span> — powered by fatsecret; label data
          from the fatsecret Platform API, used under their attribution policy.
        </li>
        <li>
          <span className="font-medium text-ink">USDA offline pack</span> — the same public-domain
          FoodData Central data pre-built into a verified on-device catalog (generic foods) and a
          kcal-only barcode pack (Branded GTINs). Rebuilt weekly; served only when its digest checks
          out.
        </li>
      </ul>
      <p className="mt-1.5 text-[0.7rem] text-ink-soft">
        Whatever you pick is cached in your own SQLite file and stays searchable offline. Your diary
        is never sent anywhere.
      </p>
    </section>
  );
}
