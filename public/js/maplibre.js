// MapLibre 6 only ships as an ES module. The Leaflet plugin and our pages expect the old
// `maplibregl` global, so this module sets it. The apps load it with K.loadMapLib
// (common.js) after they have opened; admin.html loads it with type="module" ahead of its `defer` scripts.
import * as maplibregl from '/vendor/maplibre/maplibre-gl.mjs';
window.maplibregl = maplibregl;
