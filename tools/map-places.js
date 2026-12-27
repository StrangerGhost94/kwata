// Flytte's own areas and landmarks on the map, so every zoom shows the places people in Kampala give as directions.
// It edits public/map/flytte-light.json and flytte-dark.json in place, and can be run again safely:
//   node tools/map-places.js        (then raise ?v= in K.mapStyle and VERSION in sw.js)
// The first number of each list is when it appears: 1 = across town, 2 = part of town, 3 = a few streets.
// Positions of areas come from OpenStreetMap; landmarks come from src/landmarks.js, which search uses too.
const fs = require('fs'), path = require('path');
const LANDMARKS = require('../src/landmarks');

const AREAS = [
  [1, 'Ntinda', 0.35443, 32.61364], [1, 'Kololo', 0.33411, 32.59333], [1, 'Nakasero', 0.32404, 32.58134], [1, 'Wandegeya', 0.33341, 32.57552],
  [1, 'Nakawa', 0.3292, 32.61501], [1, 'Bugolobi', 0.3139, 32.62204], [1, 'Kawempe', 0.3742, 32.55899], [1, 'Makindye', 0.28439, 32.5837],
  [1, 'Kabalagala', 0.30264, 32.59517], [1, 'Lubaga', 0.30297, 32.55548], [1, 'Luzira', 0.29749, 32.65282], [1, 'Kireka', 0.34517, 32.64839],
  [1, 'Nateete', 0.29863, 32.5325], [1, 'Ggaba', 0.26153, 32.63164], [1, 'Kisaasi', 0.3629, 32.59973], [1, 'Munyonyo', 0.24455, 32.62175],
  [1, 'Namugongo', 0.39071, 32.6542], [1, 'Bweyogerere', 0.35599, 32.67863], [1, 'Kasubi', 0.33135, 32.55636], [1, 'Kyanja', 0.39517, 32.5948],
  [2, 'Makerere', 0.33774, 32.56294], [2, 'Mulago', 0.34084, 32.57936], [2, 'Kamwokya', 0.34376, 32.59006], [2, 'Bukoto', 0.35424, 32.60073],
  [2, 'Naguru', 0.3419, 32.60637], [2, 'Mbuya', 0.32264, 32.62659], [2, 'Kyambogo', 0.35625, 32.62674], [2, 'Naalya', 0.37373, 32.63593],
  [2, 'Kyaliwajjala', 0.38021, 32.64683], [2, 'Najjera', 0.38731, 32.62523], [2, 'Kiwatule', 0.37274, 32.62987], [2, 'Kalerwe', 0.34917, 32.57195],
  [2, 'Bwaise', 0.3521, 32.56195], [2, 'Nakulabye', 0.32812, 32.56354], [2, 'Mengo', 0.31009, 32.55567], [2, 'Old Kampala', 0.31699, 32.56859],
  [2, 'Katwe', 0.2972, 32.57588], [2, 'Kibuye', 0.28899, 32.57124], [2, 'Ndeeba', 0.29218, 32.56458], [2, 'Busega', 0.30932, 32.51896],
  [2, 'Kansanga', 0.292, 32.60457], [2, 'Muyenga', 0.29911, 32.61857], [2, 'Nsambya', 0.29138, 32.58834], [2, 'Kibuli', 0.31175, 32.59577],
  [2, 'Buziga', 0.25892, 32.6177], [2, 'Bunga', 0.26676, 32.62364], [2, 'Mutundwe', 0.28273, 32.53266], [2, 'Butabika', 0.31911, 32.65666],
  [2, 'Kitintale', 0.30931, 32.63763], [2, 'Mpererwe', 0.37819, 32.57754], [2, 'Namasuba', 0.2698, 32.56909], [2, 'Zana', 0.25356, 32.56122],
  [2, 'Lubowa', 0.24145, 32.55585], [2, 'Seeta', 0.36674, 32.71313], [2, 'Lugogo', 0.32718, 32.6036],
  [3, 'Kisementi', 0.33905, 32.58864], [3, 'Kisenyi', 0.31194, 32.56922], [3, 'Namirembe', 0.31815, 32.55921], [3, 'Namuwongo', 0.31157, 32.60071],
  [3, 'Kisugu', 0.30251, 32.60374], [3, 'Kulambiro', 0.37792, 32.60682], [3, 'Kanyanya', 0.36996, 32.57757], [3, 'Kazo', 0.3609, 32.56024],
  [3, 'Lungujja', 0.31294, 32.53797], [3, 'Salaama', 0.24796, 32.61498],
];

// [when it appears, name in src/landmarks.js, icon, the short name on the map (when different)]
const PLACES = [
  [1, 'Acacia Mall', 'shop'], [1, 'Mulago National Referral Hospital', 'hospital', 'Mulago Hospital'], [1, 'Makerere University', 'college'],
  [1, 'Lugogo Mall', 'shop'], [1, 'Kampala Old Taxi Park', 'bus', 'Old Taxi Park'], [1, 'Mandela National Stadium (Namboole)', 'stadium', 'Namboole Stadium'],
  [1, 'Kyambogo University', 'college'], [1, 'Metroplex Mall Naalya', 'shop', 'Metroplex Mall'], [1, 'Freedom City Mall', 'shop', 'Freedom City'],
  [1, 'Speke Resort Munyonyo', 'lodging', 'Speke Resort'], [1, 'Kiruddu National Referral Hospital', 'hospital', 'Kiruddu Hospital'],
  [1, 'Kawempe National Referral Hospital', 'hospital', 'Kawempe Hospital'], [1, 'Uganda Martyrs Shrine Namugongo', 'religious_christian', 'Martyrs Shrine'],
  [1, 'Village Mall Bugolobi', 'shop', 'Village Mall'], [1, 'Entebbe International Airport', 'airport', 'Entebbe Airport'],
  [2, 'Garden City Mall', 'shop', 'Garden City'], [2, 'Kampala New Taxi Park', 'bus', 'New Taxi Park'], [2, 'Owino Market', 'grocery'], [2, 'Nakasero Market', 'grocery'],
  [2, 'Nakawa Market', 'grocery'], [2, 'Kalerwe Market', 'grocery'], [2, 'Wandegeya Market', 'grocery'], [2, 'Nsambya Hospital', 'hospital'], [2, 'Mengo Hospital', 'hospital'],
  [2, 'Rubaga Hospital', 'hospital', 'Lubaga Hospital'], [2, 'International Hospital Kampala (IHK)', 'hospital', 'IHK Hospital'], [2, 'Nakasero Hospital', 'hospital'],
  [2, 'Makerere University Business School (MUBS)', 'college', 'MUBS'], [2, 'Kampala International University (KIU)', 'college', 'KIU'],
  [2, 'Uganda Christian University (UCU)', 'college', 'UCU'], [2, 'Kampala Serena Hotel', 'lodging', 'Serena Hotel'], [2, 'Sheraton Kampala Hotel', 'lodging', 'Sheraton Hotel'],
  [2, 'Parliament of Uganda', 'town_hall', 'Parliament'], [2, 'Kololo Independence Grounds', 'park', 'Kololo Grounds'], [2, 'Uganda Museum', 'museum'],
  [2, 'Uganda National Mosque (Gaddafi Mosque)', 'religious_muslim', 'Gaddafi Mosque'], [2, 'Clock Tower', 'monument'], [2, 'Arena Mall Nsambya', 'shop', 'Arena Mall'],
  [2, 'Ggaba Market and Landing Site', 'grocery', 'Ggaba Market'], [2, 'Capital Shoppers Ntinda', 'grocery'], [2, 'Bahá\'í Temple', 'place_of_worship'],
  [2, 'Victoria Mall Entebbe', 'shop', 'Victoria Mall'], [2, 'US Embassy Kampala', 'embassy', 'US Embassy'],
  [3, 'Forest Mall Lugogo', 'shop', 'Forest Mall'], [3, 'Oasis Mall', 'shop'], [3, 'Qualicel Bus Terminal', 'bus'], [3, 'Kikuubo', 'shop'], [3, 'Case Hospital', 'hospital'],
  [3, 'Naguru Hospital', 'hospital'], [3, 'Golf Course Hotel', 'lodging'], [3, 'Hotel Africana', 'lodging'], [3, 'Skyz Hotel Naguru', 'lodging', 'Skyz Hotel'],
  [3, 'Protea Hotel Kampala', 'lodging', 'Protea Hotel'], [3, 'KCCA City Hall', 'town_hall', 'City Hall'], [3, 'Lugogo Sports Complex', 'stadium'], [3, 'Kasubi Tombs', 'monument'],
  [3, 'Rubaga Cathedral', 'religious_christian', 'Lubaga Cathedral'], [3, 'Namirembe Cathedral', 'religious_christian'], [3, 'Kibuli Mosque', 'religious_muslim'],
  [3, 'Kabira Country Club', 'lodging'],
];

// The same places in the map's own data, under these names: hidden so nothing shows twice.
const TWINS = ['Acacia Mall', 'The Acacia Mall', 'Garden City', 'Lugogo Shopping Mall', 'Oasis Mall', 'Metroplex Shopping Mall - Naalya', 'Freedom City Shopping Mall', 'Victoria Mall',
  'Capital Shoppers Ntinda', 'Old Taxi Park', 'New Taxi Park', 'Qualicel Bus Terminal', 'Owino Market', 'Nakasero Market', 'Nakaseero Market', 'Nakasero Market Upper Section', 'Nakawa Market',
  'Wandegeya Market', 'Mulago National Referal Hospital', 'NSAMBYA', 'Saint Francis Hospital & Nursing school Nsambya', 'Mengo Hospital', 'RUBAGA', 'Rubaga Hospital',
  'International Hospital Kampala', 'Nakasero Hospital', 'Case Hospital', 'CASE CLINIC', 'Kiruddu General Referral Hospital', 'Kawempe National Referal Hospital', 'Naguru Main Hospital',
  'China-Uganda Friendship Hospital', 'Makerere University', 'Makerere University Business School (MUBS)', 'Kyambogo University', 'Kampala International University',
  'Uganda Christian University Mukono', 'Kampala Serena Hotel', 'Sheraton Kampala Hotel', 'Golf Course Hotel', 'Skyz Hotel', 'Protea Hotel', 'KCCA Town Hall - Kampala Capital City Authority',
  'Mandela National Stadium', 'Uganda Museum', "Uganda Martyrs' Shrine", 'Rubaga Cathedral', 'Namirembe Cathedral', 'Uganda National Mosque', 'Kibuli Mosque', "Baha'i House of Worship",
  'Bahai House of Worship', 'Ggaba Market', 'Kabira Club', 'Kabira Country Club'];
// Misspelt in the map's data.
const SPELLING = { 'Kiitante Medical Centre': 'Kitante Medical Centre', 'Windisor Cresent': 'Windsor Crescent', 'Windsor Cresent': 'Windsor Crescent', 'Coral Creasent': 'Coral Crescent',
  'Katalima Cresent': 'Katalima Crescent', 'Ntinda View Cresent': 'Ntinda View Crescent', 'Kimbejja Cresent': 'Kimbejja Crescent', 'Munyongo Roundabout': 'Munyonyo Roundabout',
  'NSAMBYA RALWAYS': 'Nsambya Railways', 'Interpol and Peace supporitng Operations': 'Interpol and Peace Supporting Operations', 'Marina Resturant': 'Marina Restaurant',
  'Kiira road': 'Kira Road', 'BMK WAMPEWO': 'BMK Wampewo', 'FAMILY DOCTORS': 'Family Doctors', 'NYONDO CLINIC': 'Nyondo Clinic', 'Kifumbira Ii': 'Kifumbira II' };
// Little-known areas the map's data ranks as towns.
const SMALL_TOWNS = ['Mulungu', 'Kitebi'];

const ROADS = { light: { main: '#FBE3AE', mainEdge: '#D8B667', name: '#5A5136' }, dark: { main: '#4A6A6E', mainEdge: '#0A1416', name: '#A9BDBF' } };
const HALO = { light: '#FFFFFF', dark: 'rgba(5,14,16,.85)' };
const AREA = { light: '#24393D', dark: '#C9D8D9' };
const COLOUR = {
  light: ['match', ['get', 'icon'], 'hospital', '#B3372F', ['shop', 'grocery'], '#2B62A8', ['college'], '#7A5A2A', ['bus', 'airport', 'embassy'], '#0E6E73', ['park', 'stadium'], '#2E7040', '#4A5D60'],
  dark: ['match', ['get', 'icon'], 'hospital', '#F0A59F', ['shop', 'grocery'], '#A5C6F0', ['college'], '#DDC08F', ['bus', 'airport', 'embassy'], '#7FCBCF', ['park', 'stadium'], '#9CCFAA', '#B5C6C8'],
};
const MAIN_ROAD = ['match', ['get', 'class'], ['motorway', 'trunk', 'primary'], true, false];
const NAME = ['coalesce', ['get', 'name_en'], ['get', 'name']];
const SPELT = ['match', ['get', 'name'], ...Object.entries(SPELLING).flat(), NAME];
const point = (name, lat, lng, extra) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [lng, lat] }, properties: { name, ...extra } });
const source = (features) => ({ type: 'geojson', data: { type: 'FeatureCollection', features } });

const areas = AREAS.map(([tier, name, lat, lng], i) => point(name, lat, lng, { tier, order: i }));
const places = PLACES.map(([tier, full, icon, short], i) => {
  const l = LANDMARKS.find((x) => x.name === full);
  if (!l) throw new Error('Not in src/landmarks.js: ' + full);
  return point(short || full, l.lat, l.lng, { tier, icon, order: i });
});

for (const mode of ['light', 'dark']) {
  const file = path.join(__dirname, '..', 'public', 'map', `flytte-${mode}.json`), style = JSON.parse(fs.readFileSync(file));
  const halo = { 'text-halo-color': HALO[mode], 'text-halo-width': 1.5 }, c = ROADS[mode];
  style.sources['flytte-areas'] = source(areas); style.sources['flytte-places'] = source(places);
  style.layers = style.layers.filter((l) => !l.id.startsWith('flytte_'));
  const no = (names) => ['!', ['match', ['get', 'name'], names, true, false]];
  // Adds a rule to a layer once; running the tool again replaces it.
  const only = (l, ...rules) => { const m = l.metadata || (l.metadata = {}); if (!m.base) m.base = l.filter || ['literal', true]; l.filter = ['all', m.base, ...rules]; };
  const taken = [...new Set(AREAS.map((a) => a[1]).concat('Rubaga', 'Kisasi', 'Kyaliwajala', 'Najjeera', 'Kampala'))];
  for (const l of style.layers) {
    const src = l['source-layer'];
    if (src === 'poi') {
      l.layout['text-field'] = SPELT;
      only(l, no(TWINS));
      if (l.id === 'landmark_main') l.minzoom = 14;    // the best known are ours, from further out; clinics and small markets wait
      if (l.id === 'place_mid') l.minzoom = 14.75;
    } else if (src === 'place') {
      const cls = l.id.replace(/^(label|place)_/, '');
      if (['other', 'suburb', 'village'].includes(cls)) {
        // Village cells ("Brown Flats L", "Market Area") only matter once you're down to a few streets.
        l.minzoom = cls === 'village' || cls === 'other' ? 15.25 : 14; delete l.maxzoom;
        l.layout['text-field'] = SPELT; l.layout['text-size'] = 11; l.layout['text-font'] = ['Noto Sans Regular'];
        only(l, no(taken), ['!=', ['slice', ['get', 'name'], -2, -1], ' ']);
      } else if (cls === 'town') only(l, no(SMALL_TOWNS));
      else if (/^city/.test(cls)) l.maxzoom = 12.5;    // "Kampala" is no help inside Kampala
    } else if (src === 'transportation_name') {
      l.layout['text-field'] = SPELT; only(l, ['!', MAIN_ROAD]);
    } else if (src === 'transportation' && l.type === 'line') {
      const casing = /casing/.test(l.id);
      const edge = mode === 'light' ? '#B9C6C3' : '#0A1416', fill = mode === 'light' ? '#FFFFFF' : '#2C484C';
      if (/^highway_major_(casing|inner)$/.test(l.id)) {
        const w = (main, other) => ['match', ['get', 'class'], ['trunk', 'primary'], main, other];
        l.paint['line-color'] = casing ? w(c.mainEdge, edge) : w(c.main, fill);
        l.paint['line-width'] = casing ? ['interpolate', ['exponential', 1.3], ['zoom'], 10, w(3.6, 2.4), 13, w(6.4, 4.4), 20, w(26, 23)] : ['interpolate', ['exponential', 1.3], ['zoom'], 10, w(2.4, 1.4), 13, w(4.8, 3), 20, w(23, 20)];
        l.layout = { ...(l.layout || {}), 'line-sort-key': w(1, 0) };
      } else if (/^highway_motorway/.test(l.id)) l.paint['line-color'] = casing ? c.mainEdge : /inner/.test(l.id) ? c.main : c.mainEdge;
      else if (l.id === 'highway_major_subtle') { l.paint['line-color'] = ['match', ['get', 'class'], ['trunk', 'primary'], mode === 'light' ? c.mainEdge : c.main, edge]; l.paint['line-width'] = 1.5; }
    }
  }
  const roadNames = { id: 'flytte_main_roads', type: 'symbol', source: 'openmaptiles', 'source-layer': 'transportation_name', minzoom: 11.5, filter: MAIN_ROAD,
    layout: { 'symbol-placement': 'line', 'symbol-spacing': 320, 'text-field': SPELT, 'text-font': ['Noto Sans Regular'], 'text-rotation-alignment': 'map', 'text-size': ['interpolate', ['linear'], ['zoom'], 11.5, 10.5, 15, 13] },
    paint: { 'text-color': c.name, 'text-halo-color': mode === 'light' ? '#FFF7E3' : HALO.dark, 'text-halo-width': 1.4 } };
  const zoomOf = { places: { 3: 13.25, 2: 12.25, 1: 11 }, areas: { 3: 12.75, 2: 11.75, 1: 10.25 } };
  const place = (t) => ({ id: `flytte_places_${t}`, type: 'symbol', source: 'flytte-places', minzoom: zoomOf.places[t], filter: ['==', ['get', 'tier'], t],
    layout: { 'icon-image': ['get', 'icon'], 'icon-size': ['interpolate', ['linear'], ['zoom'], 11, 0.6, 16, 0.85], 'symbol-sort-key': ['get', 'order'], 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'],
      'text-size': ['interpolate', ['linear'], ['zoom'], 11, 10.5, 16, 12.5], 'text-variable-anchor': ['top', 'bottom', 'left', 'right'], 'text-radial-offset': 0.85, 'text-justify': 'auto', 'text-max-width': 8, 'text-padding': 3 },
    paint: { 'text-color': COLOUR[mode], ...halo } });
  const area = (t) => ({ id: `flytte_areas_${t}`, type: 'symbol', source: 'flytte-areas', minzoom: zoomOf.areas[t], maxzoom: 16.5, filter: ['==', ['get', 'tier'], t],
    layout: { 'symbol-sort-key': ['get', 'order'], 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Bold'], 'text-max-width': 8, 'text-padding': 4, 'text-size': ['interpolate', ['linear'], ['zoom'], 10, 10.5, 12, 12, 15, 14] },
    paint: { 'text-color': AREA[mode], ...halo } });
  // Later layers get their space first: main areas, then the best-known places, then the rest.
  const at = style.layers.findIndex((l) => l['source-layer'] === 'place');
  style.layers.splice(at < 0 ? style.layers.length : at, 0, roadNames);
  const end = style.layers.findIndex((l) => /^(label|place)_(town|city)/.test(l.id));
  style.layers.splice(end < 0 ? style.layers.length : end, 0, place(3), area(3), place(2), area(2), place(1), area(1));
  fs.writeFileSync(file, JSON.stringify(style));
  console.log(mode, style.layers.length, 'layers', areas.length, 'areas', places.length, 'places', Math.round(fs.statSync(file).size / 1024) + ' KB');
}
