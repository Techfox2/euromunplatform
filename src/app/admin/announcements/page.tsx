import type { Metadata } from "next";
import { AnnouncementForm, type AudienceOption } from "@/components/announcement-form";
import { AnnouncementList } from "@/components/announcement-list";
import { Card, PageHeader } from "@/components/ui";
import { requireAdminPage } from "@/lib/admin";
import { getAnnouncements } from "@/lib/committee";
import { getCommittees } from "@/lib/edition";

export const metadata: Metadata = { title: "Announcements · Admin" };

export default async function AdminAnnouncementsPage() {
  const { edition } = await requireAdminPage();
  const [committees, announcements] = await Promise.all([
    getCommittees(edition.id),
    getAnnouncements(edition.id, { limit: 200 }),
  ]);

  const audiences: AudienceOption[] = [
    { value: "participants", label: "All participants (signed-in delegates, advisors and chairs)" },
    { value: "public", label: "Everyone (also shown on the public home page)" },
    ...committees.map((c) => ({ value: `committee:${c.id}`, label: `Only ${c.abbreviation} · ${c.name}` })),
  ];
  const audienceOf = (a: (typeof announcements)[number]) =>
    a.committee_id ? `committee:${a.committee_id}` : a.is_public ? "public" : "participants";

  return (
    <main>
      <PageHeader
        title="Announcements"
        description="Announcements appear on the dashboards of the people they're for. Chairs can also post to their own committee."
      />

      <Card className="mb-8">
        <h2 className="mb-4 font-semibold">New announcement</h2>
        <AnnouncementForm key={announcements.length} audiences={audiences} />
      </Card>

      <h2 className="mb-3 text-lg font-semibold">Posted</h2>
      <AnnouncementList
        announcements={announcements}
        canDelete={() => true}
        renderEdit={(a) => (
          <AnnouncementForm
            audiences={audiences}
            announcement={{ id: a.id, title: a.title, body: a.body, audience: audienceOf(a) }}
          />
        )}
      />
    </main>
  );
}
