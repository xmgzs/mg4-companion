export { Mg4VehicleClient, MIN_REFRESH_MS } from './client.ts';
export { MG4_API_BASE, VEHICLE_STATUS_PATH, Mg4ApiError, extractStatus, toBool, toNumber } from './api.ts';
export type { Mg4VehicleStatus, Mg4ErrorKind } from './api.ts';
export { mapMg4State, mapChargeStatus } from './mapState.ts';
export {
  loadCredentials, saveCredentials, clearCredentials,
  normalizeVin, validVin, validToken, canReadState, mg4VehicleOf,
} from './credentials.ts';
export type { Mg4Credentials } from './credentials.ts';
export { useMg4Credentials } from './useMg4Credentials.ts';
