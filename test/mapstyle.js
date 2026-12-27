// The map's own areas and landmarks (tools/map-places.js): in both looks, in the right spot, and never drawn twice.
const LANDMARKS = require('../src/landmarks');
let failed = 0; const ok = (c, m) => { console.log(`${c ? '✓' : '✗'} ${m}`); if (!c) failed++; };
const styles = ['light', 'dark'].map((m) => [m, require(`../public/map/flytte-${m}.json`)]), lists = [];
for (const [m, s] of styles) {
  const areas = s.sources['flytte-areas'].data.features, places = s.sources['flytte-places'].data.features; lists.push(JSON.stringify([areas, places]));
  ok(s.layers.every((l) => l.type === 'background' || s.sources[l.source]) && new Set(s.layers.map((l) => l.id)).size === s.layers.length, `${m}: every layer has its data and its own id`);
  const names = [...areas, ...places].map((f) => f.properties.name); ok(new Set(names).size === names.length, `${m}: no place is listed twice (${names.length})`);
  ok([...areas, ...places].every((f) => { const [x, y] = f.geometry.coordinates; return x > 32.4 && x < 32.8 && y > 0 && y < 0.5; }), `${m}: all are in and around Kampala`);
  ok(places.every((f) => LANDMARKS.some((l) => l.lng === f.geometry.coordinates[0] && l.lat === f.geometry.coordinates[1])), `${m}: a landmark on the map is where search takes you`);
  // A trip across town is drawn at about zoom 11.5: main areas and landmarks have to be there by then.
  const at = (z) => s.layers.filter((l) => l.id.startsWith('flytte_') && l.minzoom <= z).map((l) => l.id);
  ok(at(11.5).includes('flytte_areas_1') && at(11.5).includes('flytte_places_1'), `${m}: a trip across town shows main areas and landmarks`);
  const poi = s.layers.filter((l) => l['source-layer'] === 'poi'), hidden = JSON.stringify(poi.map((l) => l.filter));
  ok(poi.length && ['Acacia Mall', 'Mengo Hospital', 'Owino Market'].every((n) => hidden.split(`"${n}"`).length - 1 === poi.length), `${m}: the map’s own copy of a landmark is hidden`);
}
ok(lists[0] === lists[1], 'light and dark show the same places');
console.log(failed ? `\n${failed} failed` : '\nAll passed'); process.exit(failed ? 1 : 0);
