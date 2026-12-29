# CafeCompass — Smart Cafe Finder

A coffee-discovery web application built with vanilla HTML, CSS and JavaScript. CafeCompass now uses real OpenStreetMap data (no Google Maps / no Google API keys).

## Run locally

```bash
node server.js
# http://localhost:3000
```

Open `http://localhost:3000` in your browser. The included Node server serves the app and provides small proxy endpoints for Nominatim/Overpass with caching, throttling, and a clear User-Agent.

## Real data sources

- **Map:** Leaflet.js + OpenStreetMap tiles (`© OpenStreetMap contributors`)
- **Cafe discovery:** Overpass API (real `amenity=cafe` / coffee shop data from OpenStreetMap)
- **Location search:** Nominatim (OpenStreetMap geocoding), throttled and cached
- **Nearby cafes:** Browser geolocation + Overpass radius query
- **India discovery outline:** Simplified OpenStreetMap India boundary (`assets/india-boundary.geojson`, from Nominatim relation `304716`, `© OpenStreetMap contributors`, ODbL) used only for the opening reveal

No Google API keys are required.

## Important behavior

- **No fake cafe data is shown as real.** The app only renders real cafe results returned by OpenStreetMap.
- **No demo fallback results.** If real data cannot be retrieved, the app shows a clear unavailable/error message.
- **Unavailable vs verified:** Fields not verified in source data (ratings, reviews, prices, vibe labels, study amenities, photos, etc.) are shown as *Unavailable* rather than guessed.
- **Caching & throttling:** Nominatim/Overpass requests are throttled and cached (server-side and client-side) to reduce load and respect usage policies.
- **Local-only user data:** Favourites, visited passport stamps, comparisons, and local notes stay in browser LocalStorage.

## Features preserved

- Interactive map and location-based discovery
- Search and filters
- Favourites
- Cafe comparison
- Cafe Passport (local stamps)
- Existing UI sections/animations (adapted to real-data / unavailable states)

## Structure

```
index.html          Semantic markup and Leaflet includes
css/base.css        Tokens, reset, typography
css/layout.css      Navigation, hero, grids, section layouts, footer
css/components.css  Buttons, cards, widgets, modal, toasts, map/placeholder styles
css/animations.css  Keyframes, reveal system, reduced-motion rules
js/data.js          UI vibe definitions and labeled sample testimonials (no fake cafe listings)
js/store.js         LocalStorage persistence
js/api.js           OpenStreetMap/Overpass/Nominatim/geolocation + caching/throttling
js/animations.js    Loader, IntersectionObserver, parallax, magnetic hover
js/ui.js            Rendering helpers & modal controllers
js/app.js           Application state & event orchestration
server.js           Static server + Nominatim/Overpass proxy (no API keys)
```

## Notes

- OpenStreetMap coverage varies by area. Some cafes may have limited details; missing fields are shown as unavailable.
- Please follow Nominatim/Overpass usage policies when deploying publicly (appropriate User-Agent, caching, rate limits, and your own infrastructure if needed).
