"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdminAction } from "@/lib/admin";
import { createClient } from "@/lib/supabase/server";
import { Constants } from "@/lib/database.types";
import { SECURITY_COUNCIL_P5, UN_MEMBER_STATES } from "@/lib/un-member-states";

export type ActionState = { error?: string; success?: string };

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === "" ? null : v));

const optionalDate = z
  .string()
  .trim()
  .transform((v) => (v === "" ? null : v))
  .pipe(z.iso.date().nullable());

// ---------------------------------------------------------------------------
// Edition settings
// ---------------------------------------------------------------------------

const editionSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    phase: z.enum(Constants.public.Enums.edition_phase),
    tagline: optionalText(200),
    location: optionalText(200),
    description: optionalText(5000),
    starts_on: optionalDate,
    ends_on: optionalDate,
    registration_closes_on: optionalDate,
    max_delegates_per_school: z.coerce.number().int().min(1).max(200),
  })
  .refine((v) => !v.starts_on || !v.ends_on || v.ends_on >= v.starts_on, {
    message: "The end date must be on or after the start date.",
  });

export async function updateEdition(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { edition } = await requireAdminAction();
  const parsed = editionSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input." };

  const supabase = await createClient();
  const { error } = await supabase.from("editions").update(parsed.data).eq("id", edition.id);
  if (error) return { error: "Couldn't save the settings. Please try again." };

  revalidatePath("/", "layout");
  return { success: "Settings saved." };
}

// ---------------------------------------------------------------------------
// Committees
// ---------------------------------------------------------------------------

const committeeSchema = z.object({
  id: z.uuid().optional().or(z.literal("").transform(() => undefined)),
  name: z.string().trim().min(2, "Enter a committee name").max(120),
  abbreviation: z.string().trim().min(1, "Enter an abbreviation").max(20),
  topics: z
    .string()
    .transform((v) =>
      v
        .split("\n")
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 5),
    ),
  description: optionalText(3000),
  study_guide_url: optionalText(500).pipe(
    z.string().regex(/^https?:\/\//, "The study guide link must start with http:// or https://").nullable(),
  ),
  sort_order: z.coerce.number().int().min(0).max(999),
});

export async function saveCommittee(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { edition } = await requireAdminAction();
  const parsed = committeeSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input." };

  const { id, ...values } = parsed.data;
  const supabase = await createClient();
  const { error } = id
    ? await supabase.from("committees").update(values).eq("id", id).eq("edition_id", edition.id)
    : await supabase.from("committees").insert({ ...values, edition_id: edition.id });

  if (error) {
    if (error.code === "23505") return { error: "Another committee already uses that abbreviation." };
    return { error: "Couldn't save the committee. Please try again." };
  }

  revalidatePath("/", "layout");
  return { success: id ? "Committee updated." : "Committee added." };
}

export async function deleteCommittee(formData: FormData): Promise<void> {
  const { edition } = await requireAdminAction();
  const id = z.uuid().parse(formData.get("id"));
  const supabase = await createClient();
  await supabase.from("committees").delete().eq("id", id).eq("edition_id", edition.id);
  revalidatePath("/", "layout");
}

// ---------------------------------------------------------------------------
// Application review
// ---------------------------------------------------------------------------

const reviewSchema = z.object({
  application_id: z.uuid(),
  status: z.enum(["submitted", "accepted", "waitlisted", "rejected"]),
  message: z.string().trim().max(2000),
});

export async function reviewApplication(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireAdminAction();
  const parsed = reviewSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input." };

  const supabase = await createClient();
  const { error } = await supabase.rpc("review_application", {
    p_application_id: parsed.data.application_id,
    p_status: parsed.data.status,
    p_message: parsed.data.message,
  });
  if (error) return { error: "Couldn't save the decision. Please try again." };

  revalidatePath("/admin", "layout");
  return { success: "Decision saved. The applicant sees it on their dashboard." };
}

// ---------------------------------------------------------------------------
// Country matrix
// ---------------------------------------------------------------------------

const addCountriesSchema = z.object({
  committee_id: z.uuid(),
  mode: z.enum(["list", "un", "p5", "copy"]),
  names: z.string().max(20000).optional(),
  source_committee_id: z.string().optional(),
});

export async function addCountries(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { edition } = await requireAdminAction();
  const parsed = addCountriesSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "Invalid input." };
  const { committee_id, mode } = parsed.data;

  const supabase = await createClient();
  const { data: committee } = await supabase
    .from("committees")
    .select("id")
    .eq("id", committee_id)
    .eq("edition_id", edition.id)
    .maybeSingle();
  if (!committee) return { error: "Committee not found." };

  let names: string[] = [];
  if (mode === "list") {
    names = (parsed.data.names ?? "").split(/\r?\n/).map((n) => n.trim()).filter(Boolean);
    if (names.length === 0) return { error: "Enter at least one country, one per line." };
    const tooLong = names.find((n) => n.length > 120 || n.length < 2);
    if (tooLong) return { error: `“${tooLong.slice(0, 40)}” isn't a valid country name.` };
  } else if (mode === "un") {
    names = [...UN_MEMBER_STATES];
  } else if (mode === "p5") {
    names = [...SECURITY_COUNCIL_P5];
  } else {
    const source = z.uuid().safeParse(parsed.data.source_committee_id);
    if (!source.success) return { error: "Choose a committee to copy from." };
    const { data } = await supabase
      .from("committee_countries")
      .select("name, committee:committees!inner(edition_id)")
      .eq("committee_id", source.data)
      .eq("committee.edition_id", edition.id)
      .order("sort_order")
      .order("name");
    names = (data ?? []).map((c) => c.name);
    if (names.length === 0) return { error: "That committee has no countries yet." };
  }

  const { data: added, error } = await supabase.rpc("add_committee_countries", {
    p_committee_id: committee_id,
    p_names: names,
  });
  if (error) return { error: "Couldn't add the countries. Please try again." };

  revalidatePath("/", "layout");
  const skipped = names.length - (added ?? 0);
  return {
    success: `Added ${added} ${added === 1 ? "country" : "countries"}.${skipped > 0 ? ` ${skipped} already on the list.` : ""}`,
  };
}

export async function removeCountry(formData: FormData): Promise<void> {
  const { edition } = await requireAdminAction();
  const id = z.uuid().parse(formData.get("id"));
  const supabase = await createClient();
  const { data: country } = await supabase
    .from("committee_countries")
    .select("id, committee:committees!inner(edition_id)")
    .eq("id", id)
    .eq("committee.edition_id", edition.id)
    .maybeSingle();
  if (!country) return;
  await supabase.from("committee_countries").delete().eq("id", id);
  revalidatePath("/", "layout");
}

export async function removeAllCountries(formData: FormData): Promise<void> {
  const { edition } = await requireAdminAction();
  const committeeId = z.uuid().parse(formData.get("committee_id"));
  const supabase = await createClient();
  const { data: committee } = await supabase
    .from("committees")
    .select("id")
    .eq("id", committeeId)
    .eq("edition_id", edition.id)
    .maybeSingle();
  if (!committee) return;
  await supabase.from("committee_countries").delete().eq("committee_id", committeeId);
  revalidatePath("/", "layout");
}

// ---------------------------------------------------------------------------
// Chairs
// ---------------------------------------------------------------------------

const chairSchema = z.object({
  committee_id: z.uuid(),
  full_name: z.string().trim().min(2, "Enter the chair's name").max(120),
  email: z.email("Enter a valid email address").trim().toLowerCase(),
});

export async function addChair(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { edition } = await requireAdminAction();
  const parsed = chairSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input." };

  const supabase = await createClient();
  const { data: committee } = await supabase
    .from("committees")
    .select("id")
    .eq("id", parsed.data.committee_id)
    .eq("edition_id", edition.id)
    .maybeSingle();
  if (!committee) return { error: "Committee not found." };

  const { error } = await supabase.from("committee_chairs").insert(parsed.data);
  if (error) {
    if (error.code === "23505") return { error: "That person already chairs this committee." };
    return { error: "Couldn't add the chair. Please try again." };
  }

  revalidatePath("/", "layout");
  return { success: `${parsed.data.full_name} added as chair.` };
}

export async function removeChair(formData: FormData): Promise<void> {
  const { edition } = await requireAdminAction();
  const id = z.uuid().parse(formData.get("id"));
  const supabase = await createClient();
  const { data: chair } = await supabase
    .from("committee_chairs")
    .select("id, committee:committees!inner(edition_id)")
    .eq("id", id)
    .eq("committee.edition_id", edition.id)
    .maybeSingle();
  if (!chair) return;
  await supabase.from("committee_chairs").delete().eq("id", id);
  revalidatePath("/", "layout");
}

// ---------------------------------------------------------------------------
// Allocation
// ---------------------------------------------------------------------------

const seatSchema = z.object({
  application_delegate_id: z.uuid(),
  country_id: z.uuid().optional(),
  remove: z.literal("1").optional(),
});

export async function assignSeat(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireAdminAction();
  const parsed = seatSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success || (!parsed.data.remove && !parsed.data.country_id)) {
    return { error: "Choose a committee and a country." };
  }
  const countryId = parsed.data.remove ? null : parsed.data.country_id!;

  const supabase = await createClient();
  const { error } = await supabase.rpc("assign_seat", {
    p_application_delegate_id: parsed.data.application_delegate_id,
    // The generated type says string, but the function accepts null to remove a seat.
    p_country_id: countryId as string,
  });
  if (error) {
    if (error.code === "23505") return { error: "Someone else has just taken that country. Pick another one." };
    if (error.message.includes("accepted")) return { error: "Only delegates of accepted applications can get a seat." };
    return { error: "Couldn't save the seat. Please try again." };
  }

  revalidatePath("/", "layout");
  return { success: countryId ? "Seat saved." : "Seat removed." };
}

export async function publishAllocations(): Promise<void> {
  const { edition } = await requireAdminAction();
  if (!["setup", "registration", "allocation"].includes(edition.phase)) return;
  const supabase = await createClient();
  await supabase.from("editions").update({ phase: "preparation" }).eq("id", edition.id);
  revalidatePath("/", "layout");
}
