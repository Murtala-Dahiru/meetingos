import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";

export function Pager({ page, pageSize, total, onPage, disabled }: { page: number; pageSize: number; total: number; onPage: (page: number) => void; disabled: boolean }) {
  if (total <= pageSize) return null;
  const last = Math.ceil(total / pageSize);
  return (
    <nav aria-label="Pages" className="mt-4 flex items-center justify-between gap-3 text-[13px] text-muted-foreground">
      <span className="tabular-nums">{((page - 1) * pageSize + 1).toLocaleString()}–{Math.min(page * pageSize, total).toLocaleString()} of {total.toLocaleString()}</span>
      <span className="flex gap-2">
        <Button size="sm" variant="outline" disabled={disabled || page <= 1} onClick={() => onPage(page - 1)}><ChevronLeft aria-hidden="true" /> Previous</Button>
        <Button size="sm" variant="outline" disabled={disabled || page >= last} onClick={() => onPage(page + 1)}>Next <ChevronRight aria-hidden="true" /></Button>
      </span>
    </nav>
  );
}
