/** Quick verification of Phase 8 seeded People data. Run: npx tsx scripts/p8-verify-seed.ts */
async function main() {
  const { prisma } = await import("../src/lib/server/db");
  const user = await prisma.user.findUnique({ where: { email: "demo@meetingos.dev" } });
  if (!user) throw new Error("demo user missing");
  const contacts = await prisma.contact.findMany({ where: { userId: user.id }, orderBy: { name: "asc" } });
  console.log("contacts:", contacts.length);
  for (const c of contacts)
    console.log(` - ${c.name} | ${c.emailAddress} | archived=${!!c.archivedAt} starred=${c.isStarred} src=${c.source}`);
  console.log("orgs:", await prisma.contactOrganization.count({ where: { userId: user.id } }));
  console.log("tags:", await prisma.contactTag.count({ where: { userId: user.id } }));
  console.log("affiliations:", await prisma.contactAffiliation.count());
  console.log("identities:", await prisma.contactIdentity.count({ where: { userId: user.id } }));
  console.log("notes:", await prisma.contactNote.count());
  console.log("contact follow-ups:", await prisma.followUp.count({ where: { userId: user.id, contactId: { not: null } } }));
  await prisma.$disconnect();
}
main();
