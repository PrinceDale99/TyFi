/** Cover depends on where the farm is, so its place comes from the farmer. It is never guessed. */
export const FARM_LOCATION_HINT = 'Farm location not set. Search for it, or click your farm on the map.';

export function hasFarmLocation<T extends { latitude?: number; longitude?: number }>(
  farm: T,
): farm is T & { latitude: number; longitude: number } {
  return Number.isFinite(farm.latitude) && Number.isFinite(farm.longitude);
}
