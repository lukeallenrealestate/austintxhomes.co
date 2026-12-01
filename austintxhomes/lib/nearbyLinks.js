// Resolves a neighborhood's `nearby` slugs to real URLs. Some nearby slugs
// point at areas that live outside /neighborhoods/ (Lakeway, Bee Cave) or have
// no page at all (Rollingwood, Lost Creek, The Domain); those used to render as
// /neighborhoods/<slug> links that 404. Unresolvable slugs are dropped.
const ALIASES = {
  'lakeway-tx': '/lakeway-tx',
  'spicewood-tx': '/spicewood-tx',
  'bee-cave-tx': '/bee-cave-tx',
  'bee-cave': '/bee-cave-tx',
  'steiner-ranch': '/steiner-ranch-austin',
};

let slugs;
function nearbyLinks(n) {
  if (!slugs) slugs = new Set(Object.keys(require('../data/neighborhoods')));
  return (n.nearby || []).map((slug, i) => {
    const href = slugs.has(slug) ? `/neighborhoods/${slug}` : ALIASES[slug];
    return href ? { href, name: (n.nearbyNames || [])[i] || slug } : null;
  }).filter(Boolean);
}
module.exports = nearbyLinks;
