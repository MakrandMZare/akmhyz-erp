import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AdvancedMarker,
  APILoadingStatus,
  APIProvider,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useAdvancedMarkerRef,
  useApiLoadingStatus,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  Building2,
  Compass,
  ExternalLink,
  Loader2,
  LocateFixed,
  MapPin,
  Navigation,
  Package,
  Route as RouteIcon,
  Search,
  Star,
  Truck,
  X,
} from 'lucide-react';
import type { DashboardSnapshot } from '../types/erp.ts';

interface LogisticsMapViewProps {
  snapshot: DashboardSnapshot;
}

interface ResolvedMapPlace {
  id: string;
  displayName: string;
  formattedAddress: string;
  location: google.maps.LatLngLiteral;
  googleMapsUri?: string;
  rating?: number | null;
  userRatingCount?: number | null;
  businessStatus?: string | null;
  sourceKind: 'erp-warehouse' | 'search' | 'dealer-zone';
  erpLabel?: string;
  erpSubLabel?: string;
}

interface RouteSummary {
  originName: string;
  destinationName: string;
  distanceText: string;
  durationText: string;
  travelMode: 'DRIVING' | 'TWO_WHEELER' | 'TRANSIT';
}

const MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || '';
const ATTRIBUTION_IDS = ['gmp_mcp_codeassist_v1_aistudio'];
const DEFAULT_INDIA_CENTER: google.maps.LatLngLiteral = { lat: 20.5937, lng: 78.9629 };

function isMapsQuotaError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? '');
  const upper = msg.toUpperCase();
  return (
    upper.includes('RESOURCE_EXHAUSTED') ||
    upper.includes('OVER_QUERY_LIMIT') ||
    upper.includes('QUOTAEXCEEDEDERROR') ||
    upper.includes('OVERQUOTAMAPERROR') ||
    upper.includes('429')
  );
}

function triggerQuotaBannerIfNeeded(error: unknown): boolean {
  if (isMapsQuotaError(error)) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
    return true;
  }
  return false;
}

function formatDistanceFallback(meters?: number): string {
  if (typeof meters !== 'number' || !Number.isFinite(meters)) return 'N/A';
  if (meters >= 1000) return `${(meters / 1000).toFixed(1)} km`;
  return `${Math.round(meters)} m`;
}

function formatDurationFallback(ms?: number | null): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return 'N/A';
  const totalMins = Math.max(1, Math.round(ms / 60000));
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return `${mins} mins`;
}

function useAutocompleteSuggestions(inputString: string) {
  const placesLib = useMapsLibrary('places');
  const sessionTokenRef =
    useRef<google.maps.places.AutocompleteSessionToken | null>(null);
  const [suggestions, setSuggestions] = useState<
    google.maps.places.AutocompleteSuggestion[]
  >([]);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (!placesLib) return;
    const trimmed = inputString.trim();
    if (trimmed.length < 2) {
      setSuggestions([]);
      setIsLoading(false);
      return;
    }

    let cancelled = false;
    if (!sessionTokenRef.current) {
      sessionTokenRef.current = new placesLib.AutocompleteSessionToken();
    }

    setIsLoading(true);
    const timer = window.setTimeout(() => {
      placesLib.AutocompleteSuggestion.fetchAutocompleteSuggestions({
        input: trimmed,
        sessionToken: sessionTokenRef.current ?? undefined,
        includedRegionCodes: ['IN'],
        language: 'en',
      })
        .then((res) => {
          if (!cancelled) {
            setSuggestions(res?.suggestions ?? []);
          }
        })
        .catch((err) => {
          triggerQuotaBannerIfNeeded(err);
          if (!cancelled) {
            setSuggestions([]);
          }
        })
        .finally(() => {
          if (!cancelled) {
            setIsLoading(false);
          }
        });
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [placesLib, inputString]);

  const resetSession = useCallback(() => {
    sessionTokenRef.current = null;
    setSuggestions([]);
  }, []);

  return { suggestions, isLoading, resetSession };
}

function HubMarkerWithInfo({
  place,
  isSelected,
  isOrigin,
  isDestination,
  onSelect,
  onClose,
  onSetOrigin,
  onSetDestination,
}: {
  place: ResolvedMapPlace;
  isSelected: boolean;
  isOrigin: boolean;
  isDestination: boolean;
  onSelect: () => void;
  onClose: () => void;
  onSetOrigin: (place: ResolvedMapPlace) => void;
  onSetDestination: (place: ResolvedMapPlace) => void;
}) {
  const [markerRef, marker] = useAdvancedMarkerRef();

  const pinColors = useMemo(() => {
    if (isOrigin) {
      return { background: '#059669', borderColor: '#065F46', glyphColor: '#FFFFFF' };
    }
    if (isDestination) {
      return { background: '#FF6B00', borderColor: '#C2410C', glyphColor: '#FFFFFF' };
    }
    if (place.sourceKind === 'erp-warehouse') {
      return { background: '#5B14B8', borderColor: '#3B0764', glyphColor: '#FFFFFF' };
    }
    if (place.sourceKind === 'dealer-zone') {
      return { background: '#C4007A', borderColor: '#831843', glyphColor: '#FFFFFF' };
    }
    return { background: '#1E293B', borderColor: '#0F172A', glyphColor: '#FFFFFF' };
  }, [isOrigin, isDestination, place.sourceKind]);

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={place.location}
        title={place.displayName}
        zIndex={isSelected ? 1000 : isOrigin || isDestination ? 500 : 10}
        onClick={onSelect}
      >
        <Pin
          background={pinColors.background}
          borderColor={pinColors.borderColor}
          glyphColor={pinColors.glyphColor}
          scale={isSelected ? 1.18 : 1}
        />
      </AdvancedMarker>

      {isSelected && marker && (
        <InfoWindow anchor={marker} pixelOffset={[0, -4]} onCloseClick={onClose}>
          <div className="max-w-[260px] p-1 space-y-2 text-slate-900">
            <div>
              <p className="text-xs font-bold text-slate-900 leading-snug">
                {place.displayName}
              </p>
              {place.erpLabel && (
                <p className="mt-0.5 text-[11px] font-medium text-[#5B14B8]">
                  {place.erpLabel}
                  {place.erpSubLabel ? ` · ${place.erpSubLabel}` : ''}
                </p>
              )}
              <p className="mt-1 text-[11px] text-slate-600 leading-relaxed">
                {place.formattedAddress}
              </p>
            </div>

            {typeof place.rating === 'number' && (
              <div className="flex items-center gap-1 text-[11px] text-slate-600">
                <Star className="h-3 w-3 text-amber-500 fill-amber-500" />
                <span className="font-semibold text-slate-800">{place.rating.toFixed(1)}</span>
                {typeof place.userRatingCount === 'number' && (
                  <span>({place.userRatingCount.toLocaleString('en-IN')} reviews)</span>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-100">
              <button
                type="button"
                onClick={() => onSetOrigin(place)}
                className="rounded border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100 cursor-pointer"
              >
                Set Origin
              </button>
              <button
                type="button"
                onClick={() => onSetDestination(place)}
                className="rounded border border-orange-200 bg-orange-50 px-2 py-1 text-[11px] font-medium text-orange-800 hover:bg-orange-100 cursor-pointer"
              >
                Set Destination
              </button>
              {place.googleMapsUri && (
                <a
                  href={place.googleMapsUri}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#5B14B8] hover:underline ml-auto"
                >
                  Open Maps
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          </div>
        </InfoWindow>
      )}
    </>
  );
}

function LogisticsMapWorkspace({ snapshot }: LogisticsMapViewProps) {
  const map = useMap('janbazar-logistics-map');
  const loadingStatus = useApiLoadingStatus();
  const placesLib = useMapsLibrary('places');
  const routesLib = useMapsLibrary('routes');

  const [placesList, setPlacesList] = useState<ResolvedMapPlace[]>([]);
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(null);
  const [originPlaceId, setOriginPlaceId] = useState<string>('');
  const [destinationPlaceId, setDestinationPlaceId] = useState<string>('');
  const [travelMode, setTravelMode] = useState<'DRIVING' | 'TWO_WHEELER' | 'TRANSIT'>(
    'DRIVING',
  );

  const [searchInput, setSearchInput] = useState('');
  const [searchingPlaces, setSearchingPlaces] = useState(false);
  const [syncingErpHubs, setSyncingErpHubs] = useState(false);
  const [computingRoute, setComputingRoute] = useState(false);
  const [locatingUser, setLocatingUser] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const [routeSummary, setRouteSummary] = useState<RouteSummary | null>(null);

  const activePolylinesRef = useRef<google.maps.Polyline[]>([]);
  const initialSyncDoneRef = useRef(false);

  const { suggestions, isLoading: autocompleteLoading, resetSession } =
    useAutocompleteSuggestions(searchInput);

  // Build warehouse & regional aggregates directly from PostgreSQL ERP snapshot
  const erpWarehouses = useMemo(() => {
    const grouped: Record<
      string,
      { name: string; skuCount: number; totalUnits: number; lowStockCount: number }
    > = {};
    for (const item of snapshot.inventoryItems) {
      if (!grouped[item.warehouse]) {
        grouped[item.warehouse] = {
          name: item.warehouse,
          skuCount: 0,
          totalUnits: 0,
          lowStockCount: 0,
        };
      }
      grouped[item.warehouse].skuCount += 1;
      grouped[item.warehouse].totalUnits += item.stockQty;
      if (item.stockQty <= item.reorderThreshold) {
        grouped[item.warehouse].lowStockCount += 1;
      }
    }
    return Object.values(grouped);
  }, [snapshot.inventoryItems]);

  const erpRegions = useMemo(() => {
    const grouped: Record<string, { region: string; partnerCount: number }> = {};
    for (const user of snapshot.users) {
      if (!grouped[user.region]) {
        grouped[user.region] = { region: user.region, partnerCount: 0 };
      }
      grouped[user.region].partnerCount += 1;
    }
    return Object.values(grouped);
  }, [snapshot.users]);

  const clearRoutePolylines = useCallback(() => {
    for (const poly of activePolylinesRef.current) {
      poly.setMap(null);
    }
    activePolylinesRef.current = [];
  }, []);

  useEffect(() => {
    return () => {
      clearRoutePolylines();
    };
  }, [clearRoutePolylines]);

  const upsertPlaces = useCallback((incoming: ResolvedMapPlace[]) => {
    if (incoming.length === 0) return;
    setPlacesList((prev) => {
      const merged: Record<string, ResolvedMapPlace> = {};
      for (const item of prev) {
        merged[item.id] = item;
      }
      for (const item of incoming) {
        merged[item.id] = item;
      }
      return Object.values(merged);
    });
  }, []);

  const toResolvedPlace = (
    p: google.maps.places.Place,
    sourceKind: ResolvedMapPlace['sourceKind'],
    erpLabel?: string,
    erpSubLabel?: string,
  ): ResolvedMapPlace | null => {
    if (!p.location) return null;
    const lat = typeof p.location.lat === 'function' ? p.location.lat() : Number(p.location.lat);
    const lng = typeof p.location.lng === 'function' ? p.location.lng() : Number(p.location.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return {
      id: p.id || `${lat.toFixed(5)},${lng.toFixed(5)}`,
      displayName: p.displayName || erpLabel || 'Verified Hub Location',
      formattedAddress: p.formattedAddress || 'Address available on Google Maps',
      location: { lat, lng },
      googleMapsUri: p.googleMapsURI ?? undefined,
      rating: p.rating ?? null,
      userRatingCount: p.userRatingCount ?? null,
      businessStatus: p.businessStatus ?? null,
      sourceKind,
      erpLabel,
      erpSubLabel,
    };
  };

  const locateWarehouseOrZone = useCallback(
    async (
      queryText: string,
      sourceKind: ResolvedMapPlace['sourceKind'],
      erpLabel?: string,
      erpSubLabel?: string,
    ) => {
      if (!placesLib) {
        setMapError('Places library is still initializing. Please try again in a moment.');
        return null;
      }
      setMapError(null);
      try {
        const res = await placesLib.Place.searchByText({
          textQuery: `${queryText}, India`,
          fields: [
            'id',
            'displayName',
            'formattedAddress',
            'location',
            'googleMapsURI',
            'rating',
            'userRatingCount',
            'businessStatus',
          ],
          maxResultCount: 1,
          region: 'IN',
          language: 'en',
          internalUsageAttributionIds: ATTRIBUTION_IDS,
        });
        const first = res?.places?.[0];
        if (!first) {
          return null;
        }
        const resolved = toResolvedPlace(first, sourceKind, erpLabel, erpSubLabel);
        if (resolved) {
          upsertPlaces([resolved]);
          setSelectedPlaceId(resolved.id);
          if (map) {
            map.panTo(resolved.location);
            map.setZoom(11);
          }
        }
        return resolved;
      } catch (err) {
        if (!triggerQuotaBannerIfNeeded(err)) {
          setMapError(
            err instanceof Error
              ? err.message
              : 'Unable to resolve hub location via Places API.',
          );
        }
        return null;
      }
    },
    [placesLib, upsertPlaces, map],
  );

  const syncAllErpWarehouses = useCallback(async () => {
    if (!placesLib || erpWarehouses.length === 0) return;
    setSyncingErpHubs(true);
    setMapError(null);
    try {
      const resolvedHubs: ResolvedMapPlace[] = [];
      for (const wh of erpWarehouses.slice(0, 6)) {
        const cleanQuery = wh.name
          .replace(/Hub|Depot|Warehouse/gi, '')
          .trim();
        const res = await placesLib.Place.searchByText({
          textQuery: `${cleanQuery || wh.name} logistics hub, India`,
          fields: [
            'id',
            'displayName',
            'formattedAddress',
            'location',
            'googleMapsURI',
            'rating',
            'userRatingCount',
            'businessStatus',
          ],
          maxResultCount: 1,
          region: 'IN',
          language: 'en',
          internalUsageAttributionIds: ATTRIBUTION_IDS,
        });
        const first = res?.places?.[0];
        if (first) {
          const item = toResolvedPlace(
            first,
            'erp-warehouse',
            wh.name,
            `${wh.skuCount} SKUs · ${wh.totalUnits} units`,
          );
          if (item) resolvedHubs.push(item);
        }
      }
      if (resolvedHubs.length > 0) {
        upsertPlaces(resolvedHubs);
        setOriginPlaceId((curr) => curr || resolvedHubs[0].id);
        if (resolvedHubs.length > 1) {
          setDestinationPlaceId((curr) => curr || resolvedHubs[1].id);
        }
        if (map) {
          const bounds = new google.maps.LatLngBounds();
          resolvedHubs.forEach((h) => bounds.extend(h.location));
          map.fitBounds(bounds, 48);
        }
      }
    } catch (err) {
      if (!triggerQuotaBannerIfNeeded(err)) {
        setMapError(
          err instanceof Error
            ? err.message
            : 'Unable to locate ERP warehouse hubs.',
        );
      }
    } finally {
      setSyncingErpHubs(false);
    }
  }, [placesLib, erpWarehouses, upsertPlaces, map]);

  // Initial lookup of ERP warehouses on first load once Places library is ready
  useEffect(() => {
    if (!placesLib || initialSyncDoneRef.current) return;
    initialSyncDoneRef.current = true;
    void syncAllErpWarehouses();
  }, [placesLib, syncAllErpWarehouses]);

  const handleSelectSuggestion = async (
    suggestion: google.maps.places.AutocompleteSuggestion,
  ) => {
    if (!placesLib || !suggestion.placePrediction) return;
    setMapError(null);
    setSearchingPlaces(true);
    try {
      const place = suggestion.placePrediction.toPlace();
      await place.fetchFields({
        fields: [
          'id',
          'displayName',
          'formattedAddress',
          'location',
          'viewport',
          'googleMapsURI',
          'rating',
          'userRatingCount',
          'businessStatus',
        ],
      });
      const resolved = toResolvedPlace(place, 'search');
      if (resolved) {
        upsertPlaces([resolved]);
        setSelectedPlaceId(resolved.id);
        if (map) {
          if (place.viewport) {
            map.fitBounds(place.viewport);
          } else {
            map.panTo(resolved.location);
            map.setZoom(13);
          }
        }
      }
      setSearchInput('');
      resetSession();
    } catch (err) {
      if (!triggerQuotaBannerIfNeeded(err)) {
        setMapError(
          err instanceof Error ? err.message : 'Failed to load place details.',
        );
      }
    } finally {
      setSearchingPlaces(false);
    }
  };

  const handleTextSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = searchInput.trim();
    if (!trimmed || !placesLib) return;
    setSearchingPlaces(true);
    setMapError(null);
    try {
      const res = await placesLib.Place.searchByText({
        textQuery: trimmed,
        fields: [
          'id',
          'displayName',
          'formattedAddress',
          'location',
          'googleMapsURI',
          'rating',
          'userRatingCount',
          'businessStatus',
        ],
        maxResultCount: 5,
        region: 'IN',
        language: 'en',
        internalUsageAttributionIds: ATTRIBUTION_IDS,
      });
      const mapped = (res?.places ?? [])
        .map((p) => toResolvedPlace(p, 'search'))
        .filter((x): x is ResolvedMapPlace => x !== null);
      if (mapped.length === 0) {
        setMapError(`No Google Maps places matched "${trimmed}". Try a broader city or corridor.`);
      } else {
        upsertPlaces(mapped);
        setSelectedPlaceId(mapped[0].id);
        resetSession();
        if (map) {
          const bounds = new google.maps.LatLngBounds();
          mapped.forEach((m) => bounds.extend(m.location));
          map.fitBounds(bounds, 56);
        }
      }
    } catch (err) {
      if (!triggerQuotaBannerIfNeeded(err)) {
        setMapError(
          err instanceof Error ? err.message : 'Unable to execute Places search.',
        );
      }
    } finally {
      setSearchingPlaces(false);
    }
  };

  const handleComputeRoute = async () => {
    if (!routesLib || !map) {
      setMapError('Routes library or map viewport is still initializing.');
      return;
    }
    const origin = placesList.find((p) => p.id === originPlaceId);
    const destination = placesList.find((p) => p.id === destinationPlaceId);
    if (!origin || !destination) {
      setMapError('Select both an Origin Hub and a Destination Hub to compute a dispatch route.');
      return;
    }
    if (origin.id === destination.id) {
      setMapError('Origin and Destination must be different locations.');
      return;
    }

    setComputingRoute(true);
    setMapError(null);
    clearRoutePolylines();
    setRouteSummary(null);

    try {
      const isRoadMode = travelMode === 'DRIVING' || travelMode === 'TWO_WHEELER';
      const { routes } = await routesLib.Route.computeRoutes({
        origin: origin.location,
        destination: destination.location,
        travelMode,
        fields: ['path', 'distanceMeters', 'durationMillis', 'localizedValues', 'viewport', 'legs'],
        ...(isRoadMode ? { routingPreference: 'TRAFFIC_AWARE' as const } : {}),
        language: 'en',
        region: 'IN',
        internalUsageAttributionIds: ATTRIBUTION_IDS,
      });

      const primaryRoute = routes?.[0];
      if (!primaryRoute) {
        setMapError('No route found between the selected hubs for this travel mode.');
        return;
      }

      const polylines = primaryRoute.createPolylines({
        polylineOptions: {
          strokeColor: '#5B14B8',
          strokeOpacity: 0.92,
          strokeWeight: 5,
        },
      });
      polylines.forEach((poly) => poly.setMap(map));
      activePolylinesRef.current = polylines;

      if (primaryRoute.viewport) {
        map.fitBounds(primaryRoute.viewport, 48);
      }

      setRouteSummary({
        originName: origin.erpLabel || origin.displayName,
        destinationName: destination.erpLabel || destination.displayName,
        distanceText:
          primaryRoute.localizedValues?.distance ||
          formatDistanceFallback(primaryRoute.distanceMeters),
        durationText:
          primaryRoute.localizedValues?.duration ||
          formatDurationFallback(primaryRoute.durationMillis),
        travelMode,
      });
    } catch (err) {
      if (!triggerQuotaBannerIfNeeded(err)) {
        setMapError(
          err instanceof Error
            ? err.message
            : 'Unable to load route data. Please check your network or API quota.',
        );
      }
    } finally {
      setComputingRoute(false);
    }
  };

  const handleLocateMe = () => {
    if (!('geolocation' in navigator) || !map) {
      setMapError('Browser geolocation is unavailable in this environment.');
      return;
    }
    setLocatingUser(true);
    setMapError(null);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const coords = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        };
        map.panTo(coords);
        map.setZoom(12);
        if (placesLib) {
          try {
            const res = await placesLib.Place.searchByText({
              textQuery: 'logistics warehouse commercial hub',
              locationBias: { center: coords, radius: 25000 },
              fields: [
                'id',
                'displayName',
                'formattedAddress',
                'location',
                'googleMapsURI',
                'rating',
                'userRatingCount',
              ],
              maxResultCount: 4,
              region: 'IN',
              language: 'en',
              internalUsageAttributionIds: ATTRIBUTION_IDS,
            });
            const nearby = (res?.places ?? [])
              .map((p) => toResolvedPlace(p, 'search', 'Nearby Logistics Hub'))
              .filter((x): x is ResolvedMapPlace => x !== null);
            if (nearby.length > 0) {
              upsertPlaces(nearby);
            }
          } catch (err) {
            triggerQuotaBannerIfNeeded(err);
          }
        }
        setLocatingUser(false);
      },
      (geoErr) => {
        setLocatingUser(false);
        setMapError(geoErr.message || 'Location permission was declined.');
      },
      { timeout: 8000 },
    );
  };

  if (
    loadingStatus === APILoadingStatus.FAILED ||
    loadingStatus === APILoadingStatus.AUTH_FAILURE
  ) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900">
        Unable to initialize Google Maps JavaScript API. Please check your network connection or API key configuration.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between border-b border-slate-200 pb-6">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Google Maps Platform · Places API (New) · Routes API · Advanced Markers
          </p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Supply Network & Dispatch Route Map
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            disabled={syncingErpHubs || !placesLib || erpWarehouses.length === 0}
            onClick={syncAllErpWarehouses}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:border-[#5B14B8] hover:text-[#5B14B8] transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            {syncingErpHubs ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Building2 className="h-3.5 w-3.5 text-[#5B14B8]" />
            )}
            Sync ERP Warehouses
          </button>

          <button
            type="button"
            disabled={locatingUser}
            onClick={handleLocateMe}
            title="Uses browser GPS only when clicked to discover nearby logistics hubs"
            className="inline-flex items-center gap-2 rounded-lg bg-[#5B14B8] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#4A0D9E] transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            {locatingUser ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <LocateFixed className="h-3.5 w-3.5" />
            )}
            Locate Near Me
          </button>
        </div>
      </div>

      {mapError && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
          <span>{mapError}</span>
          <button
            type="button"
            onClick={() => setMapError(null)}
            className="p-1 text-amber-700 hover:text-amber-950 cursor-pointer"
            aria-label="Dismiss map message"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        {/* Left: Interactive Google Map + Route Planner Controls */}
        <div className="lg:col-span-8 space-y-4">
          {/* Places API (New) Autocomplete & Text Search */}
          <div className="relative">
            <form onSubmit={handleTextSearchSubmit} className="flex gap-2">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Search hubs, industrial estates, transport depots, or dealer cities..."
                  className="w-full rounded-lg border border-slate-200 bg-white pl-9 pr-8 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#5B14B8] focus:outline-none"
                />
                {(autocompleteLoading || searchingPlaces) && (
                  <Loader2 className="absolute right-3 top-2.5 h-4 w-4 animate-spin text-[#5B14B8]" />
                )}
              </div>
              <button
                type="submit"
                disabled={!searchInput.trim() || searchingPlaces || !placesLib}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap cursor-pointer"
              >
                <Compass className="h-3.5 w-3.5" />
                Find Place
              </button>
            </form>

            {suggestions.length > 0 && (
              <ul className="absolute left-0 right-0 top-full mt-1.5 z-30 rounded-xl border border-slate-200 bg-white shadow-lg divide-y divide-slate-100 max-h-64 overflow-y-auto">
                {suggestions.map((suggestion, idx) => (
                  <li key={`${suggestion.placePrediction?.placeId || idx}`}>
                    <button
                      type="button"
                      onClick={() => void handleSelectSuggestion(suggestion)}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-left text-xs text-slate-800 hover:bg-slate-50 cursor-pointer"
                    >
                      <MapPin className="h-3.5 w-3.5 text-[#5B14B8] shrink-0" />
                      <span className="truncate">
                        {suggestion.placePrediction?.text.text || 'Place suggestion'}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Explicit CSS height container for Google Map (CF2) */}
          <div className="w-full h-[460px] lg:h-[540px] rounded-xl overflow-hidden border border-slate-200 relative bg-slate-100">
            <GoogleMap
              id="janbazar-logistics-map"
              mapId="DEMO_MAP_ID"
              defaultCenter={DEFAULT_INDIA_CENTER}
              defaultZoom={5}
              gestureHandling="greedy"
              internalUsageAttributionIds={ATTRIBUTION_IDS}
              style={{ width: '100%', height: '100%' }}
            >
              {placesList.map((place) => (
                <HubMarkerWithInfo
                  key={place.id}
                  place={place}
                  isSelected={selectedPlaceId === place.id}
                  isOrigin={originPlaceId === place.id}
                  isDestination={destinationPlaceId === place.id}
                  onSelect={() => setSelectedPlaceId(place.id)}
                  onClose={() => setSelectedPlaceId(null)}
                  onSetOrigin={(p) => setOriginPlaceId(p.id)}
                  onSetDestination={(p) => setDestinationPlaceId(p.id)}
                />
              ))}
            </GoogleMap>
          </div>

          {/* Dispatch Route Builder (Routes API via JS SDK) */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                  <Truck className="h-4 w-4 text-[#5B14B8]" />
                  Live Dispatch Route Calculator
                </h2>
                <p className="text-xs text-slate-500">
                  Traffic-aware freight routing via Routes API
                </p>
              </div>
              {routeSummary && (
                <div className="flex items-center gap-3 text-xs font-mono">
                  <span className="font-semibold text-[#5B14B8]">{routeSummary.distanceText}</span>
                  <span className="text-slate-300">|</span>
                  <span className="font-semibold text-slate-900">{routeSummary.durationText}</span>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 items-end">
              <div className="sm:col-span-4">
                <label htmlFor="route-origin-select" className="block text-xs font-medium text-slate-700">
                  Origin Hub
                </label>
                <select
                  id="route-origin-select"
                  value={originPlaceId}
                  onChange={(e) => setOriginPlaceId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-[#5B14B8] focus:outline-none"
                >
                  <option value="">Select origin...</option>
                  {placesList.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.erpLabel ? `${p.erpLabel} (${p.displayName})` : p.displayName}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-4">
                <label htmlFor="route-destination-select" className="block text-xs font-medium text-slate-700">
                  Destination Hub
                </label>
                <select
                  id="route-destination-select"
                  value={destinationPlaceId}
                  onChange={(e) => setDestinationPlaceId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-[#5B14B8] focus:outline-none"
                >
                  <option value="">Select destination...</option>
                  {placesList.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.erpLabel ? `${p.erpLabel} (${p.displayName})` : p.displayName}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="route-mode-select" className="block text-xs font-medium text-slate-700">Mode</label>
                <select
                  id="route-mode-select"
                  value={travelMode}
                  onChange={(e) =>
                    setTravelMode(e.target.value as 'DRIVING' | 'TWO_WHEELER' | 'TRANSIT')
                  }
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-[#5B14B8] focus:outline-none"
                >
                  <option value="DRIVING">Freight / Car</option>
                  <option value="TWO_WHEELER">2-Wheeler</option>
                  <option value="TRANSIT">Transit</option>
                </select>
              </div>

              <div className="sm:col-span-2 flex gap-2">
                <button
                  type="button"
                  disabled={computingRoute || !originPlaceId || !destinationPlaceId}
                  onClick={handleComputeRoute}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#5B14B8] px-3 py-2 text-xs font-medium text-white hover:bg-[#4A0D9E] transition-colors disabled:opacity-40 cursor-pointer"
                >
                  {computingRoute ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RouteIcon className="h-3.5 w-3.5" />
                  )}
                  Route
                </button>
              </div>
            </div>

            {routeSummary && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">
                <span>
                  <strong className="text-slate-900">{routeSummary.originName}</strong> →{' '}
                  <strong className="text-slate-900">{routeSummary.destinationName}</strong> (
                  {routeSummary.travelMode})
                </span>
                <button
                  type="button"
                  onClick={() => {
                    clearRoutePolylines();
                    setRouteSummary(null);
                  }}
                  className="text-slate-500 hover:text-slate-900 underline cursor-pointer"
                >
                  Clear Route
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Right: ERP Warehouses, Dealer Regions & Located Pins */}
        <aside className="lg:col-span-4 space-y-5">
          {/* ERP Warehouses from Cloud SQL */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <Package className="h-4 w-4 text-[#5B14B8]" />
                ERP Inventory Warehouses ({erpWarehouses.length})
              </h2>
            </div>
            {erpWarehouses.length === 0 ? (
              <p className="text-xs text-slate-500">
                Sign in with Google or add inventory SKUs to sync warehouse hubs automatically.
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {erpWarehouses.map((wh) => (
                  <div
                    key={wh.name}
                    className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 truncate">{wh.name}</p>
                      <p className="text-[11px] text-slate-500">
                        {wh.skuCount} SKUs · {wh.totalUnits} units
                        {wh.lowStockCount > 0 ? ` · ${wh.lowStockCount} low stock` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={!placesLib}
                      onClick={() =>
                        void locateWarehouseOrZone(
                          wh.name,
                          'erp-warehouse',
                          wh.name,
                          `${wh.skuCount} SKUs · ${wh.totalUnits} units`,
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-[#5B14B8] hover:border-[#5B14B8] shrink-0 cursor-pointer"
                    >
                      <Navigation className="h-3 w-3" />
                      Locate
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 6-Tier Dealer Regions from Cloud SQL */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900">
              Active Dealer Distribution Zones ({erpRegions.length})
            </h2>
            {erpRegions.length === 0 ? (
              <p className="text-xs text-slate-500">
                Sign in with Google to view registered dealer zones across your network.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 max-h-56 overflow-y-auto pr-1">
                {erpRegions.map((reg) => (
                  <div
                    key={reg.region}
                    className="py-2 first:pt-0 last:pb-0 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-900 truncate">{reg.region}</p>
                      <p className="text-[11px] text-slate-500">
                        {reg.partnerCount} registered partner{reg.partnerCount === 1 ? '' : 's'}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={!placesLib}
                      onClick={() =>
                        void locateWarehouseOrZone(
                          reg.region.replace(/·/g, ' '),
                          'dealer-zone',
                          reg.region,
                          `${reg.partnerCount} tier partner(s)`,
                        )
                      }
                      className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:border-[#C4007A] hover:text-[#C4007A] shrink-0 cursor-pointer"
                    >
                      Pin Zone
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Located Google Maps Places */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900">
              Located Map Pins ({placesList.length})
            </h2>
            {placesList.length === 0 ? (
              <p className="text-xs text-slate-500">
                Click <strong>Sync ERP Warehouses</strong> or search for a logistics hub to populate live Google Maps pins.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto pr-1">
                {placesList.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setSelectedPlaceId(p.id);
                      if (map) {
                        map.panTo(p.location);
                        map.setZoom(11);
                      }
                    }}
                    className={`w-full py-2.5 px-2 text-left rounded-lg transition-colors cursor-pointer ${
                      selectedPlaceId === p.id ? 'bg-slate-50' : 'hover:bg-slate-50/70'
                    }`}
                  >
                    <p className="text-xs font-semibold text-slate-900 truncate">
                      {p.displayName}
                    </p>
                    <p className="text-[11px] text-slate-500 truncate">
                      {p.formattedAddress}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

export function LogisticsMapView({ snapshot }: LogisticsMapViewProps) {
  if (!MAPS_API_KEY) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 space-y-2">
        <h2 className="text-base font-semibold text-amber-950">
          Google Maps Platform API Key Pending Reload
        </h2>
        <p className="text-xs text-amber-900 leading-relaxed">
          Google Maps Platform setup has been provisioned. Restart or refresh the development server if <code>VITE_GOOGLE_MAPS_API_KEY</code> is not yet active in your browser runtime.
        </p>
      </div>
    );
  }

  return (
    <APIProvider
      apiKey={MAPS_API_KEY}
      libraries={['marker', 'places', 'routes']}
      region="IN"
      language="en"
    >
      <LogisticsMapWorkspace snapshot={snapshot} />
    </APIProvider>
  );
}
