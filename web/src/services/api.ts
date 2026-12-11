// AutoLedger API Service — split by domain under ./api/ while keeping a single `api` import.
export * from './api/types'
import { vehiclesApi } from './api/vehicles'
import { drivesApi } from './api/drives'
import { costsApi } from './api/costs'

export const api = {
  ...vehiclesApi,
  ...drivesApi,
  ...costsApi,
}
