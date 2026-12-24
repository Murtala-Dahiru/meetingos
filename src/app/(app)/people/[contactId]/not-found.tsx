import Link from "next/link";
import { UserX } from "lucide-react";
import { PageContainer } from "@/components/app/page-header";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";

export default function PersonNotFound() {
  return (
    <PageContainer>
      <EmptyState size="lg" icon={UserX} title="This person isn't in your People" description="They may have been deleted, or the link belongs to somebody else's account." actions={<Link href="/people?tab=directory" className={buttonVariants({ variant: "outline", size: "sm" })}>All people</Link>} />
    </PageContainer>
  );
}
