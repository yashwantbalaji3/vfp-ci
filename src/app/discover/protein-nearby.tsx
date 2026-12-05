"use client";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import type { MapPlace } from "@/contracts/map";
import { HOODS, hoodByKey, miles } from "@/contracts/neighbourhoods";
import { findOrigin, hoodOrigin, nearestHood, orderFrom, type NearbyCard, type Origin } from "@/contracts/protein-discovery";

const MapCanvas = dynamic(() => import("./map-canvas"), {
  ssr: false,
  loading: () => (
    <div className="map-canvas loading" role="status">
      Loading the map…
    </div>
  ),
});

/** Only a neighbourhood key is remembered, on this device, and only when the person says so. Never a position. */
const HOME_KEY = "vfp.homeArea";
const readHome = () => {
  try {
    return hoodByKey(window.localStorage.getItem(HOME_KEY) ?? undefined);
  } catch {
    return null;
  }
};
const writeHome = (key: string | null) => {
  try {
    if (key) window.localStorage.setItem(HOME_KEY, key);
    else window.localStorage.removeItem(HOME_KEY);
  } catch {
    /* storage blocked: the choice lasts for this visit only */
  }
};

const SHOW = 8;

/**
 * Discover's location-first, protein-first section (owner directive 30 Nov 2026 18:38 UTC; docs/109 section 3).
 *
 * Where to look from: the person's location (asked only when they press the button; the distance is worked out
 * here in the browser and the position is never sent or stored), one of the twelve areas, or a street, restaurant
 * or area typed in (matched against our own listings only). A home area is remembered on this device only when the
 * person sets it; browsing another area never changes it. The list and the map show the same restaurants.
 */
export function ProteinNearby({ cards, dietName, streetUrl, initialNear }: { cards: NearbyCard[]; dietName: string | null; streetUrl: string | null; initialNear: string | null }) {
  const [origin, setOrigin] = useState<Origin | null>(() => {
    const h = hoodByKey(initialNear ?? undefined);
    return h ? hoodOrigin(h) : null;
  });
  const [home, setHome] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [typed, setTyped] = useState("");
  const [view, setView] = useState<"list" | "map">("list");
  const [selected, setSelected] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [mapBroken, setMapBroken] = useState(false);
  // On a wide screen the map sits beside the list; on a phone it opens only when asked, so it never loads unseen.
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 900px)");
    const on = () => setWide(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  const listRef = useRef<HTMLUListElement>(null);

  // A saved home area is the starting point when the link names no area.
  useEffect(() => {
    const h = readHome();
    // Device storage is only readable after the first render (the server has none).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setHome(h?.key ?? null);
    if (!initialNear && h) setOrigin(hoodOrigin(h));
  }, [initialNear]);

  const ordered = useMemo(() => orderFrom(cards, origin), [cards, origin]);
  const shown = all ? ordered : ordered.slice(0, SHOW);
  const fitKey = origin ? `${origin.kind}:${origin.lat.toFixed(4)},${origin.lon.toFixed(4)}` : "all";

  function chooseHood(key: string) {
    const h = hoodByKey(key);
    if (!h) return;
    setOrigin(hoodOrigin(h));
    setNote(null);
    setAll(false);
    // The browsed area goes in the link so it can be shared or reopened; a person's own position never does.
    const u = new URL(window.location.href);
    u.searchParams.set("near", h.key);
    window.history.replaceState(null, "", u);
  }

  function clearOrigin() {
    setOrigin(null);
    setNote(null);
    const u = new URL(window.location.href);
    u.searchParams.delete("near");
    window.history.replaceState(null, "", u);
  }

  function useMyLocation() {
    if (!("geolocation" in navigator)) {
      setNote("This browser can't share a location. Pick an area or type a street instead.");
      return;
    }
    setBusy(true);
    setNote(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setBusy(false);
        const here = { lat: pos.coords.latitude, lon: pos.coords.longitude };
        const h = nearestHood(here);
        if (!h) {
          setNote("You seem to be outside the Boston area we cover. Pick an area to browse instead.");
          return;
        }
        setOrigin({ kind: "me", ...here, label: "your location" });
        setAll(false);
      },
      (err) => {
        setBusy(false);
        setNote(
          err.code === err.PERMISSION_DENIED
            ? "Location is turned off for this site. That's fine: pick an area or type a street instead."
            : "We couldn't get your location just now. Pick an area or type a street instead.",
        );
      },
      { enableHighAccuracy: false, maximumAge: 300_000, timeout: 10_000 },
    );
  }

  function search() {
    const o = findOrigin(typed, cards);
    if (!o) {
      setNote(`We couldn't match "${typed.trim()}" to one of our areas, streets or restaurants. Try an area name such as Fenway, or a street such as Boylston.`);
      return;
    }
    if (o.kind === "hood" && o.hoodKey) chooseHood(o.hoodKey);
    else {
      setOrigin(o);
      setNote(null);
      setAll(false);
    }
  }

  function select(slug: string) {
    setSelected(slug);
    const i = ordered.findIndex((c) => c.slug === slug);
    if (i >= SHOW) setAll(true);
    window.requestAnimationFrame(() => listRef.current?.querySelector(`[data-slug="${CSS.escape(slug)}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
  }

  const mapPlaces: MapPlace[] = useMemo(
    () =>
      ordered.map((c) => ({
        id: c.slug,
        slug: c.slug,
        name: c.name,
        neighborhood: c.area,
        locality: null,
        cuisines: c.cuisine ? [c.cuisine] : null,
        priceBand: null,
        venueType: null,
        lat: c.lat,
        lon: c.lon,
        distanceM: c.meters,
        dishCount: c.meals,
        dishes: [],
        mine: null,
      })),
    [ordered],
  );

  const homeHood = hoodByKey(home ?? undefined);
  const within = origin ? ordered.filter((c) => (c.meters ?? 0) <= 1609).length : null;

  return (
    <section aria-labelledby="near-h" className="disc-sec" data-testid="protein-nearby">
      <div className="sec-head">
        <h2 className="h-sec" id="near-h">
          High-protein {dietName ? `${dietName} ` : ""}meals near you
        </h2>
      </div>

      <div className="near-controls" data-testid="near-controls">
        <button type="button" className="btn primary" onClick={useMyLocation} disabled={busy} data-testid="near-me">
          {busy ? "Finding you…" : "Use my location"}
        </button>
        {/* Not a <form>: Discover's filters already wrap this section in one, and forms can't nest. */}
        <div className="near-search" role="search" aria-label="Look near a street, restaurant or area">
          <label htmlFor="near-q" className="sr-only">
            Street, restaurant or area
          </label>
          <input
            id="near-q"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                search();
              }
            }}
            placeholder="Street, restaurant or area"
            autoComplete="off"
            enterKeyHint="search"
            data-testid="near-q"
          />
          <button type="button" className="btn" onClick={search} data-testid="near-go">
            Go
          </button>
        </div>
      </div>
      <p className="s13 muted" style={{ margin: "6px 0 0" }}>
        Your location is used on this device only to sort by distance. It isn&rsquo;t sent or saved.
      </p>

      <nav className="chips scroll" aria-label="Browse an area" data-testid="near-hoods" style={{ marginTop: 8 }}>
        {HOODS.map((h) => (
          <button key={h.key} type="button" className="chip" aria-current={origin?.hoodKey === h.key ? "true" : undefined} onClick={() => chooseHood(h.key)} data-hood={h.key}>
            {h.label}
          </button>
        ))}
      </nav>

      {note && (
        <p className="callout" role="status" data-testid="near-note" style={{ marginTop: 8 }}>
          {note}
        </p>
      )}

      <p className="s14" style={{ margin: "8px 0" }} data-testid="near-summary" aria-live="polite">
        {origin ? (
          <>
            Nearest first from <strong>{origin.label}</strong>
            {within !== null ? `: ${within} ${within === 1 ? "restaurant" : "restaurants"} within a mile` : ""}.{" "}
            <button type="button" className="link-btn plain" onClick={clearOrigin} data-testid="near-clear">
              Show all of Boston
            </button>
            {origin.kind === "hood" && origin.hoodKey && origin.hoodKey !== home && (
              <>
                {" · "}
                <button
                  type="button"
                  className="link-btn plain"
                  onClick={() => {
                    writeHome(origin.hoodKey!);
                    setHome(origin.hoodKey!);
                  }}
                  data-testid="near-set-home"
                >
                  Make this my home area
                </button>
              </>
            )}
            {homeHood && origin.hoodKey !== homeHood.key && (
              <>
                {" · "}
                <button type="button" className="link-btn plain" onClick={() => chooseHood(homeHood.key)} data-testid="near-go-home">
                  Back to {homeHood.label}
                </button>
              </>
            )}
          </>
        ) : (
          <>All {cards.length} restaurants with researched menus, highest-protein dish first. Pick an area or use your location to sort by distance.</>
        )}
        {homeHood && origin?.hoodKey === homeHood.key && <span className="ntag" style={{ marginLeft: 6 }}>Home area</span>}
      </p>

      <div className="seg near-toggle" role="group" aria-label="List or map">
        <button type="button" aria-pressed={view === "list"} onClick={() => setView("list")}>
          List
        </button>
        <button type="button" aria-pressed={view === "map"} onClick={() => setView("map")} data-testid="near-map-btn">
          Map
        </button>
      </div>

      <div className="near-layout" data-view={view}>
        <div className="near-list">
          {cards.length === 0 ? (
            <div className="empty">
              <p>No researched restaurant has meals that fit {dietName ?? "your diet"} yet.</p>
            </div>
          ) : (
            <ul className="near-cards" ref={listRef} data-testid="near-cards">
              {shown.map((c) => (
                <li
                  key={c.slug}
                  data-slug={c.slug}
                  className="ncard"
                  data-selected={selected === c.slug || hover === c.slug ? "true" : undefined}
                  data-testid="near-card"
                  onMouseEnter={() => setHover(c.slug)}
                  onMouseLeave={() => setHover(null)}
                >
                  <div className="ncard-head">
                    <h3>
                      <Link href={`/places/${c.slug}`}>{c.name}</Link>
                    </h3>
                    {c.meters !== null && <span className="dist">{miles(c.meters)}</span>}
                  </div>
                  <p className="meta">{[c.cuisine, c.area ?? c.street].filter(Boolean).join(" · ")}</p>
                  <p className="s14" style={{ margin: "4px 0" }}>
                    {c.meals} {c.meals === 1 ? "meal" : "meals"}
                    {dietName ? ` fit ${dietName}` : ""}
                    {c.vegetarian > 0 ? ` · ${c.vegetarian} labelled vegetarian or vegan` : ""}
                    {c.vegan > 0 ? ` (${c.vegan} vegan)` : ""}
                    {c.price ? ` · ${c.price}` : ""}
                  </p>
                  {c.top ? (
                    <p className="ntop" data-testid="near-top">
                      <span className="g">{c.top.grams}</span>{" "}
                      <span>
                        <Link href={`/meals/${c.top.dishId}`}>{c.top.label}</Link>
                        <span className="s13 muted"> · top protein, {c.top.basis}</span>
                      </span>
                    </p>
                  ) : (
                    <p className="s14 muted" data-testid="near-top-none" style={{ margin: "4px 0" }}>
                      No protein figure on this menu yet. See its meals for what&rsquo;s known.
                    </p>
                  )}
                  {c.top && (
                    <p className="s13 muted" style={{ margin: "2px 0" }} data-testid="near-average">
                      {c.averageText}
                    </p>
                  )}
                  {c.staleDays !== null && (
                    <p className="s13" style={{ margin: "2px 0" }} data-testid="near-stale">
                      Menu read {c.staleDays} days ago: prices and dishes may have changed.
                    </p>
                  )}
                  <div className="foot">
                    {c.myRating !== null && <span className="ntag">You rated a meal here {c.myRating} of 5</span>}
                    <Link className="btn small" href={`/places/${c.slug}#top-protein-h`}>
                      See meals
                    </Link>
                    <button type="button" className="btn small" onClick={() => { setSelected(c.slug); setView("map"); }}>
                      On the map
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {!all && ordered.length > SHOW && (
            <button type="button" className="btn" onClick={() => setAll(true)} data-testid="near-more">
              Show all {ordered.length}
            </button>
          )}
        </div>
        <div className="near-map map-wrap">
          {!wide && view !== "map" ? null : mapBroken ? (
            <div className="map-canvas broken" role="status">
              The map couldn&rsquo;t load here. The list has the same restaurants.
            </div>
          ) : (
            <MapCanvas
              places={mapPlaces}
              view="places"
              focus={origin ? { kind: "radius", lat: origin.lat, lon: origin.lon, radiusM: 1609, radiusText: "1 mile" } : { kind: "market" }}
              fitKey={fitKey}
              selectedId={selected}
              hoverId={hover}
              areas={[]}
              streetUrl={streetUrl}
              onSelect={select}
              onHover={setHover}
              onUserMove={() => undefined}
              onUnavailable={() => setMapBroken(true)}
              onBackground={() => undefined}
            />
          )}
        </div>
      </div>
    </section>
  );
}
