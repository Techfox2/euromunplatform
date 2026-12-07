"use client";

import { useActionState } from "react";
import { Button, Field, FormMessage, Input, Select, Textarea } from "@/components/ui";
import { addChair, addCountries, type ActionState } from "../../actions";

export function AddCountriesForm({
  committeeId,
  otherCommittees,
}: {
  committeeId: string;
  otherCommittees: { id: string; label: string }[];
}) {
  const [state, action, pending] = useActionState<ActionState, FormData>(addCountries, {});

  return (
    <div className="flex flex-col gap-4">
      <form action={action} className="flex flex-col gap-3">
        <input type="hidden" name="committee_id" value={committeeId} />
        <input type="hidden" name="mode" value="list" />
        <Field label="Add countries" htmlFor="country-names" hint="One country per line. Names already on the list are skipped.">
          <Textarea id="country-names" name="names" rows={4} placeholder={"France\nJapan\nKenya"} />
        </Field>
        <Button type="submit" disabled={pending} className="self-start">
          Add countries
        </Button>
      </form>

      <div className="flex flex-col gap-2 border-t border-border pt-4">
        <p className="text-sm font-medium">Or add a preset</p>
        <div className="flex flex-wrap gap-2">
          <form action={action}>
            <input type="hidden" name="committee_id" value={committeeId} />
            <input type="hidden" name="mode" value="un" />
            <Button type="submit" variant="secondary" disabled={pending}>
              All 193 UN member states
            </Button>
          </form>
          <form action={action}>
            <input type="hidden" name="committee_id" value={committeeId} />
            <input type="hidden" name="mode" value="p5" />
            <Button type="submit" variant="secondary" disabled={pending}>
              Security Council P5
            </Button>
          </form>
        </div>
        {otherCommittees.length > 0 && (
          <form action={action} className="flex flex-wrap items-end gap-2">
            <input type="hidden" name="committee_id" value={committeeId} />
            <input type="hidden" name="mode" value="copy" />
            <Field label="Copy the list of another committee" htmlFor="copy-source" className="min-w-48 flex-1">
              <Select id="copy-source" name="source_committee_id" defaultValue="">
                <option value="" disabled>
                  Choose a committee
                </option>
                {otherCommittees.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Button type="submit" variant="secondary" disabled={pending}>
              Copy
            </Button>
          </form>
        )}
      </div>
      <FormMessage state={state} />
    </div>
  );
}

export function AddChairForm({ committeeId }: { committeeId: string }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(addChair, {});

  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="committee_id" value={committeeId} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name" htmlFor="chair-name">
          <Input id="chair-name" name="full_name" required autoComplete="off" />
        </Field>
        <Field label="Email" htmlFor="chair-email">
          <Input id="chair-email" name="email" type="email" required autoComplete="off" />
        </Field>
      </div>
      <FormMessage state={state} />
      <Button type="submit" disabled={pending} className="self-start">
        {pending ? "Adding…" : "Add chair"}
      </Button>
    </form>
  );
}
