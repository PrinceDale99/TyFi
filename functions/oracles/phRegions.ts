import { toSymbol } from '../zk/request';

/**
 * The 18 regions the app sells cover in (frontend/src/constants.ts
 * PHILIPPINE_REGIONS), with the provinces and place names PAGASA uses in
 * tropical cyclone wind signal (TCWS) lists.
 *
 * `symbol` is the vault region: the same Free text -> Symbol transform the
 * frontend subscribes policies with (toSymbol), so an alert for a region
 * matches the region a policy was bought in.
 *
 * Municipality names are deliberately absent: several collide with provinces
 * (Quezon, Rizal and Roxas are towns in Palawan), and PAGASA lists them inside
 * parentheses, which the parser strips.
 */
export interface PhRegion {
  name: string;
  symbol: string;
  lat: number;
  lon: number;
  /** Names that put this region under a TCWS. Matched case-insensitively. */
  areas: string[];
}

const region = (name: string, lat: number, lon: number, areas: string[]): PhRegion => ({
  name,
  symbol: toSymbol(name),
  lat,
  lon,
  areas,
});

export const PH_REGIONS: PhRegion[] = [
  region('Ilocos Region', 16.6159, 120.3209, ['Ilocos Region', 'Ilocos Norte', 'Ilocos Sur', 'La Union', 'Pangasinan']),
  region('Cagayan Valley', 17.6132, 121.727, ['Cagayan Valley', 'Batanes', 'Babuyan Islands', 'Cagayan', 'Isabela', 'Nueva Vizcaya', 'Quirino']),
  region('Central Luzon', 15.4828, 120.712, ['Central Luzon', 'Aurora', 'Bataan', 'Bulacan', 'Nueva Ecija', 'Pampanga', 'Tarlac', 'Zambales']),
  region('CALABARZON', 14.2144, 121.1633, ['CALABARZON', 'Batangas', 'Cavite', 'Laguna', 'Quezon', 'Rizal']),
  region('MIMAROPA Region', 13.41, 121.18, [
    'MIMAROPA', 'Marinduque', 'Occidental Mindoro', 'Oriental Mindoro', 'Mindoro', 'Palawan',
    'Kalayaan Islands', 'Calamian Islands', 'Cuyo Islands', 'Romblon',
  ]),
  region('Bicol Region', 13.6218, 123.1948, ['Bicol Region', 'Albay', 'Camarines Norte', 'Camarines Sur', 'Catanduanes', 'Masbate', 'Sorsogon']),
  region('Western Visayas', 10.7202, 122.5621, ['Western Visayas', 'Aklan', 'Antique', 'Capiz', 'Guimaras', 'Iloilo']),
  region('Central Visayas', 10.3157, 123.8854, ['Central Visayas', 'Bohol', 'Cebu', 'Bantayan Islands', 'Camotes Islands']),
  region('Eastern Visayas', 11.2444, 125.0031, ['Eastern Visayas', 'Biliran', 'Eastern Samar', 'Leyte', 'Northern Samar', 'Samar', 'Southern Leyte']),
  region('Zamboanga Peninsula', 7.8286, 123.4347, ['Zamboanga Peninsula', 'Zamboanga del Norte', 'Zamboanga del Sur', 'Zamboanga Sibugay', 'Zamboanga City']),
  region('Northern Mindanao', 8.4542, 124.6319, ['Northern Mindanao', 'Bukidnon', 'Camiguin', 'Lanao del Norte', 'Misamis Occidental', 'Misamis Oriental', 'Cagayan de Oro']),
  region('Davao Region', 7.1907, 125.4553, ['Davao Region', 'Davao de Oro', 'Davao del Norte', 'Davao del Sur', 'Davao Occidental', 'Davao Oriental', 'Davao City']),
  region('SOCCSKSARGEN', 6.5, 124.85, ['SOCCSKSARGEN', 'Cotabato', 'North Cotabato', 'Sarangani', 'South Cotabato', 'Sultan Kudarat', 'General Santos']),
  region('Caraga Region', 8.9475, 125.5406, ['Caraga', 'Agusan del Norte', 'Agusan del Sur', 'Dinagat Islands', 'Surigao del Norte', 'Surigao del Sur', 'Siargao']),
  region('National Capital Region', 14.5995, 120.9842, ['National Capital Region', 'Metro Manila', 'Quezon City', 'City of Manila']),
  region('Cordillera Administrative Region', 16.4023, 120.596, [
    'Cordillera', 'Abra', 'Apayao', 'Benguet', 'Ifugao', 'Kalinga', 'Mountain Province', 'Baguio City',
  ]),
  region('Bangsamoro Autonomous Region in Muslim Mindanao', 7.2217, 124.2428, [
    'Bangsamoro', 'BARMM', 'Basilan', 'Lanao del Sur', 'Maguindanao del Norte', 'Maguindanao del Sur', 'Maguindanao',
    'Sulu', 'Tawi-Tawi', 'Cotabato City', 'Isabela City',
  ]),
  region('Negros Island Region', 10.0, 123.0, ['Negros Island Region', 'Negros Occidental', 'Negros Oriental', 'Negros', 'Siquijor']),
];

/** Every vault region symbol this oracle may raise an alert for. */
export const PH_REGION_SYMBOLS: string[] = PH_REGIONS.map((r) => r.symbol);
