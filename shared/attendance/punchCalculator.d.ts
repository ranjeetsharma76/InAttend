export type PunchMode = 'EVERY_PUNCH' | 'FIRST_LAST' | 'SINGLE_PUNCH';

export declare const PUNCH_MODES: readonly PunchMode[];

export interface PunchInput {
  id?: string;
  occurred_at?: string;
  occurredAt?: string;
  direction?: 'IN' | 'OUT' | string;
  review_status?: string;
  reviewStatus?: string;
  reviewFlags?: string[];
}

export interface ShiftWindowInput {
  attendanceDate: string;
  startTime?: string;
  endTime?: string;
  overnight?: boolean;
  timeZone?: string;
  captureBeforeMinutes?: number;
  captureAfterMinutes?: number;
}

export interface ShiftWindowResult {
  attendanceDate: string;
  timeZone: string;
  overnight: boolean;
  shiftStartUtc: string;
  shiftEndUtc: string;
  captureStartUtc: string;
  captureEndUtc: string;
  scheduledMinutes: number;
}

export interface EvaluateAttendanceInput {
  punchMode?: PunchMode;
  punches?: PunchInput[];
  shift?: Partial<ShiftWindowResult> | null;
  autoBreakMinutes?: number;
  breakThresholdMinutes?: number;
  halfDayMinutes?: number;
  minPresentMinutes?: number;
  graceMinutes?: number;
  onApprovedLeave?: boolean;
  isHoliday?: boolean;
  isWeeklyOff?: boolean;
  timeZone?: string;
}

export interface EvaluateAttendanceResult {
  punchMode: PunchMode;
  timeZone: string;
  punchCount: number;
  pairsCompleted: number;
  grossWorkedMinutes: number;
  autoBreakDeducted: number;
  netWorkedMinutes: number;
  lateMinutes: number;
  firstInAt: string | null;
  lastPunchAt: string | null;
  status: string;
  reviewStatus: 'NONE' | 'REVIEW_PENDING' | 'APPROVED' | 'REJECTED';
  reviewFlags: string[];
  exceptions: string[];
}

export declare function localPartsInZone(isoInstant: string, timeZone?: string): {
  date: string;
  hhmm: string;
  minutesOfDay: number;
};

export declare function zoneLocalToUtcIso(dateYmd: string, hhmm: string, timeZone?: string): string;
export declare function addDaysYmd(dateYmd: string, deltaDays: number): string;
export declare function buildShiftWindowUtc(input: ShiftWindowInput): ShiftWindowResult;
export declare function evaluateDailyAttendance(input?: EvaluateAttendanceInput): EvaluateAttendanceResult;
