import { getShiftContinuation } from './storage';
import { PumpReading } from '../types';
import { getCurrentUser } from './auth';

function emptyReadings(): PumpReading[] {
  return Array.from({ length: getCurrentUser().pumpCount }, (_, index) => ({
    pumpNumber: index + 1, start: 0, end: 0, volume: 0,
    discountLiters: 0, discountPrice: 0, regularPrice: 0,
  }));
}

export async function getLastPumpReadings(): Promise<PumpReading[]> {
  const continuation = await getShiftContinuation();
  if (continuation.pumps.length === 0) {
    return emptyReadings();
  }
  return continuation.pumps;
}
