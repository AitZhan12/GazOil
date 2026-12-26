export interface Operator {
  id: string;
  name: string;
  active: boolean;
  hourlyRate: number;
}

export interface StationInfo {
  id: string;
  name: string;
  pumpCount: number;
  activePumpNumbers: number[];
}

export interface ShiftHandoff {
  id: string;
  previousShiftId: string;
  fromOperatorId: string;
  fromOperatorName: string;
  toOperatorId: string;
  toOperatorName: string;
  status: 'WAITING' | 'COMPLETED' | 'CANCELLED';
  createdAt: string;
}

export interface PumpReading {
  pumpNumber: number;
  start: number;
  end: number;
  volume: number; // calculated
  discountLiters: number;
  discountPrice: number;
  regularPrice: number;
}

// Тип смены: сутки | день | ночь — определяет зарплатную ставку.
export type ShiftType = 'full' | 'day' | 'night';

export const SHIFT_TYPE_LABELS: Record<ShiftType, string> = {
  full: 'Сутки',
  day: 'День',
  night: 'Ночь',
};

export interface Shift {
  id: string;
  operatorId: string;
  receivedById?: string;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  shiftType: ShiftType;
  cashCollected: boolean;
  cashReceived?: number;
  voucherReceived?: number;
  pumps: PumpReading[];
  
  // Ввод владельца — только литры и безнал
  voucherLiters: number;
  cardLiters: number;
  discountLiters: number;
  kaspiQR: number;
  kaspiTransfer: number;
  halykQR: number;
  halykTransfer: number;

  // Цены 107/112 — снапшот смены (берётся из настроек при создании)
  discountPrice: number;
  regularPrice: number;

  // Calculated fields — строки «как на листе»
  totalLiters: number;
  discountAmount: number;   // наличные по 107 = дисконт (л) × 107
  remainderLiters: number;  // остаток (л)
  baseAmount: number;       // общая сумма по 112 = остаток × 112
  cashByBase: number;       // наличные по 112 (может быть < 0)
  cashByDiscount: number;   // наличные по 107 (= discountAmount)
  totalCash: number;        // ИТОГО НАЛИЧНЫМИ
  totalRevenue: number;     // выручка всего (для журнала/отчёта)

  // Зарплата за смену (считает бэк по настройкам)
  baseSalary: number;   // ставка по типу смены
  bonus: number;        // ступенчатый бонус за объём
  payout: number;       // итого за смену = ставка + бонус
}

export interface ShiftContinuation {
  endDate: string | null;
  endTime: string | null;
  pumps: PumpReading[];
}

export interface WaterRecord {
  id: string;
  operatorId: string;
  date: string;
  time: string;
  receivedQuantity: number;
  deliveryQuantity: number;
  soldQuantity: number;
  balanceQuantity: number;
}

// Общие цены 107/112 (раздел «Настройки»).
export interface FuelPrice {
  pumpNumber: number;
  discountPrice: number;
  basePrice: number;
}

export interface BonusTier {
  thresholdLiters: number;
  bonusAmount: number;
}

export interface AppSettings {
  rateFull: number;
  rateDay: number;
  rateNight: number;
  hourlyRate: number;
  defaultDiscountPrice: number;
  defaultBasePrice: number;
  initialStockLiters: number;   // начальный остаток газа в резервуаре
  tankCapacityLiters: number;   // объём резервуара (0 = без контроля перелива)
  measurementToleranceLiters: number; // погрешность замера при заливке (л)
  bonusTiers: BonusTier[];
}

// Приход газа (поставка в резервуар).
export interface GasDelivery {
  id: string;
  date: string;        // ISO ГГГГ-ММ-ДД
  time: string;        // ЧЧ:ММ
  liters: number;
  supplier?: string;
  note?: string;
}

// Обнуление резервуара (газ закончился — остаток сброшен в ноль).
export interface TankReset {
  id: string;
  date: string;          // ISO ГГГГ-ММ-ДД
  time: string;          // ЧЧ:ММ
  note?: string;
  pumpReadings: number[]; // показания колонок станции на момент обнуления
}

export interface MonthlyOperatorStats {
  operatorId: string;
  operatorName: string;
  shiftsCount: number;
  totalLiters: number;
  voucherLiters: number;
  totalRevenue: number;
  baseSalary: number;
  bonus: number;
  totalPayout: number;
  cashDebt: number; // непогашенный долг по кассе за отчётный месяц
  voucherDebt: number; // непогашенный долг по талонам за отчётный месяц
}

export interface AuditEvent {
  id: number;
  actorUsername: string;
  action: string;
  entityType: string;
  entityId?: string;
  stationName: string;
  operatorName?: string;
  details?: string;
  occurredAt: string;
}
