import Link from "next/link";
import { Building2 } from "lucide-react";
import { PageContainer } from "@/components/app/page-header";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";

export default function OrganizationNotFound() {
  return (
    <PageContainer>
      <EmptyState size="lg" icon={Building2} title="This organization isn't in your People" description="It may have been deleted, or the link belongs to somebody else's account." actions={<Link href="/people?tab=organizations" className={buttonVariants({ variant: "outline", size: "sm" })}>All organizations</Link>} />
    </PageContainer>
  );
}
