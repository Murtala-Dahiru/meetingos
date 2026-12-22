/** Calendar math for the month view — presentation only, no scheduling logic. */

export interface DayCell {
  date: Date;
  inMonth: boolean;
  isToday: boolean;
}

/** 42-cell (6 week) matrix for the month containing `year`/`month`. */
export function getMonthMatrix(year: number, month: number, weekStartsOn: 0 | 1): DayCell[] {
  const first = new Date(year, month, 1);
  const start = new Date(first);
  const shift = (first.getDay() - weekStartsOn + 7) % 7;
  start.setDate(first.getDate() - shift);

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const cells: DayCell[] = [];
  for (let index = 0; index < 42; index += 1) {
    const date = new Date(start);
    date.setDate(start.getDate() + index);
    cells.push({
      date,
      inMonth: date.getMonth() === month,
      isToday: date.getTime() === today.getTime(),
    });
  }
  return cells;
}

export function getWeekdayLabels(weekStartsOn: 0 | 1): string[] {
  const labels = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return weekStartsOn === 1 ? [...labels.slice(1), labels[0]!] : labels;
}

export function formatMonthYear(date: Date): string {
  return date.toLocaleDateString("en-US", { month: "long", year: "numeric" });
}

export function addMonths(date: Date, delta: number): Date {
  return new Date(date.getFullYear(), date.getMonth() + delta, 1);
}
