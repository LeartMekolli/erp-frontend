"use client";

import { CircleCheck, TriangleAlert } from "lucide-react";
import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";

import { OFFLINE } from "@/components/auth/copy";
import { LoadFailure } from "@/components/data/load-failure";
import { useMe } from "@/components/session/session-gate";
import { useReportUnsaved } from "@/components/settings/unsaved-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorMessage } from "@/lib/api/error-message";
import { isApiProblem } from "@/lib/api/problem";
import type { PricingProfile } from "@/lib/api/schema-types";
import { formatRate } from "@/lib/format/money";
import { amountSchema, percentSchema } from "@/lib/pricing/editor";
import { usePricingProfile, useSavePricingProfile } from "@/lib/pricing/queries";
import { hoursAndDays } from "@/lib/pricing/words";
import { useOnline } from "@/lib/query/use-online";

/** The profile's ranges (erp-api `PUT /pricing/profile`): margin 0 to 1000 percent, quotes held 1 to 720 hours. */
const MAX_MARGIN = 1000;
const MIN_HOURS = 1;
const MAX_HOURS = 720;
const HOURS_WORDS = `Use a whole number from ${MIN_HOURS} to ${MAX_HOURS}`;

const MARGIN_SCHEMA = percentSchema(MAX_MARGIN);

type Field = "margin_percent" | "overhead_per_piece" | "quote_valid_hours";

/** What is typed, as text: money and percents stay strings from the first key to the request. */
interface Fields {
  margin: string;
  overhead: string;
  hours: string;
}

const fieldsOf = (profile: PricingProfile): Fields => ({
  margin: profile.margin_percent,
  overhead: profile.overhead_per_piece,
  hours: String(profile.quote_valid_hours),
});

/** Hours as a whole number from 1 to 720, or null. Hours are a count, not an amount, so a number is fine here. */
function hoursOf(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d{1,4}$/.test(trimmed)) return null;
  const hours = Number.parseInt(trimmed, 10);
  return hours >= MIN_HOURS && hours <= MAX_HOURS ? hours : null;
}

/** What is wrong with each typed field, before anything is sent. */
function checkFields(fields: Fields): Partial<Record<Field, string>> {
  const errors: Partial<Record<Field, string>> = {};
  const margin = MARGIN_SCHEMA.safeParse(fields.margin.trim());
  if (!margin.success) errors.margin_percent = margin.error.issues[0]?.message ?? "Check this value";
  const overhead = amountSchema.safeParse(fields.overhead.trim());
  if (!overhead.success) errors.overhead_per_piece = overhead.error.issues[0]?.message ?? "Check this value";
  if (hoursOf(fields.hours) === null) errors.quote_valid_hours = HOURS_WORDS;
  return errors;
}

const FIELD_IDS: Field[] = ["margin_percent", "overhead_per_piece", "quote_valid_hours"];

/**
 * The Workspace defaults tab: Margin, Overhead per piece and Quotes hold for, with one Save. Plain controlled inputs (three
 * fields, one request), as the role editor does. Without `pricing.write` the values are text. Quotes already given keep their
 * price, which the saved message says.
 */
export function DefaultsTab({ canWrite }: { canWrite: boolean }) {
  const profile = usePricingProfile();
  if (!profile.data) {
    return profile.isPending ? (
      <div role="status" aria-label="Loading the defaults" className="flex flex-col gap-2 pt-1">
        {[0, 1, 2].map((n) => (
          <div key={n} aria-hidden className="h-12 animate-pulse rounded-lg bg-ground motion-reduce:animate-none" />
        ))}
      </div>
    ) : (
      <div className="px-1 pt-1">
        <LoadFailure error={profile.error} fallback="The defaults couldn’t be loaded." onRetry={() => void profile.refetch()} />
      </div>
    );
  }
  return canWrite ? <DefaultsForm initial={profile.data} /> : <DefaultsText profile={profile.data} />;
}

const HELP = {
  margin: "Added on top of what a piece costs, as profit.",
  overhead: "Added to every piece.",
  hours: "A quote keeps its price this long.",
};

function DefaultsText({ profile }: { profile: PricingProfile }) {
  const me = useMe();
  const currency = me.data?.workspace.default_currency ?? "";
  return (
    <dl className="flex flex-col gap-4 px-1">
      <Item term="Margin" help={HELP.margin}>
        {`${profile.margin_percent}%`}
      </Item>
      <Item term="Overhead per piece" help={HELP.overhead}>
        {currency ? formatRate(profile.overhead_per_piece, currency) : profile.overhead_per_piece}
      </Item>
      <Item term="Quotes hold for" help={HELP.hours}>
        {hoursAndDays(profile.quote_valid_hours)}
      </Item>
    </dl>
  );
}

function Item({ term, help, children }: { term: string; help: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-sm text-ink-2">{term}</dt>
      <dd className="text-sm font-semibold text-ink">{children}</dd>
      <dd className="text-caption text-ink-2">{help}</dd>
    </div>
  );
}

function DefaultsForm({ initial }: { initial: PricingProfile }) {
  const uid = useId();
  const online = useOnline();
  const me = useMe();
  const save = useSavePricingProfile();
  const report = useReportUnsaved();
  const currency = me.data?.workspace.default_currency ?? "";
  // What is saved, so "changed" compares against it and a Save puts what erp-api answers back in the fields.
  const [saved, setSaved] = useState(initial);
  const [fields, setFields] = useState(() => fieldsOf(initial));
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [topError, setTopError] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);

  const base = fieldsOf(saved);
  const changed = fields.margin !== base.margin || fields.overhead !== base.overhead || fields.hours !== base.hours;
  useEffect(() => {
    report(changed ? "You changed the workspace defaults. They will be lost." : null);
  }, [changed, report]);

  const ids: Record<Field, string> = {
    margin_percent: `${uid}-margin`,
    overhead_per_piece: `${uid}-overhead`,
    quote_valid_hours: `${uid}-hours`,
  };

  function change(patch: Partial<Fields>, field: Field) {
    setFields((now) => ({ ...now, ...patch }));
    setErrors((now) => ({ ...now, [field]: undefined }));
    setJustSaved(false);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!online || save.isPending) return;
    setTopError(null);
    setJustSaved(false);
    const found = checkFields(fields);
    setErrors(found);
    const first = FIELD_IDS.find((field) => found[field]);
    if (first) {
      document.getElementById(ids[first])?.focus();
      return;
    }
    try {
      const result = await save.mutateAsync({
        margin_percent: fields.margin.trim(),
        overhead_per_piece: fields.overhead.trim(),
        quote_valid_hours: hoursOf(fields.hours) ?? MIN_HOURS,
      });
      setSaved(result);
      setFields(fieldsOf(result));
      setJustSaved(true);
    } catch (error) {
      const placed: Partial<Record<Field, string>> = {};
      const other: string[] = [];
      if (isApiProblem(error) && error.status === 400 && error.errors?.length) {
        for (const item of error.errors) {
          const field = FIELD_IDS.find((one) => one === item.path);
          if (field) placed[field] = item.message;
          else other.push(item.message);
        }
      } else {
        other.push(errorMessage(error));
      }
      setErrors(placed);
      setTopError(other.length > 0 ? other.join(" ") : null);
      const first = FIELD_IDS.find((field) => placed[field]);
      if (first) document.getElementById(ids[first])?.focus();
    }
  }

  const hours = hoursOf(fields.hours);

  return (
    <form noValidate onSubmit={(event) => void submit(event)} className="flex max-w-xl flex-col gap-5 px-1">
      {topError && (
        <p role="alert" className="flex items-start gap-2 rounded-xl bg-late/10 px-3.5 py-3 text-sm text-late-ink [overflow-wrap:anywhere]">
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          {topError}
        </p>
      )}

      <FieldBox id={ids.margin_percent} label="Margin" help={HELP.margin} error={errors.margin_percent} suffix="%">
        <Input
          id={ids.margin_percent}
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          value={fields.margin}
          aria-invalid={errors.margin_percent ? true : undefined}
          aria-describedby={describedBy(ids.margin_percent, errors.margin_percent)}
          className="pr-10"
          onChange={(event) => change({ margin: event.target.value }, "margin_percent")}
        />
      </FieldBox>

      <FieldBox id={ids.overhead_per_piece} label="Overhead per piece" help={HELP.overhead} error={errors.overhead_per_piece} suffix={currency}>
        <Input
          id={ids.overhead_per_piece}
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          value={fields.overhead}
          aria-invalid={errors.overhead_per_piece ? true : undefined}
          aria-describedby={describedBy(ids.overhead_per_piece, errors.overhead_per_piece)}
          className="pr-16"
          onChange={(event) => change({ overhead: event.target.value }, "overhead_per_piece")}
        />
      </FieldBox>

      <FieldBox
        id={ids.quote_valid_hours}
        label="Quotes hold for"
        help={HELP.hours}
        error={errors.quote_valid_hours}
        suffix="hours"
        extra={hours !== null ? hoursAndDays(hours) : null}
      >
        <Input
          id={ids.quote_valid_hours}
          inputMode="numeric"
          autoComplete="off"
          value={fields.hours}
          aria-invalid={errors.quote_valid_hours ? true : undefined}
          aria-describedby={describedBy(ids.quote_valid_hours, errors.quote_valid_hours)}
          className="pr-16"
          onChange={(event) => change({ hours: event.target.value }, "quote_valid_hours")}
        />
      </FieldBox>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" className="pointer-coarse:h-11" disabled={!online || save.isPending || !changed} aria-busy={save.isPending || undefined}>
          {save.isPending ? "Saving…" : "Save"}
        </Button>
        {!online && (
          <span role="status" className="text-caption text-ink-2">
            {OFFLINE}
          </span>
        )}
        <span role="status" className="text-sm text-ink">
          {justSaved && !changed && (
            <span className="flex items-center gap-2">
              <CircleCheck aria-hidden className="size-4 shrink-0 text-ship" />
              Saved. Quotes already given keep their price.
            </span>
          )}
        </span>
      </div>
    </form>
  );
}

const describedBy = (id: string, error: string | undefined) => (error ? `${id}-error` : `${id}-help`);

function FieldBox({
  id,
  label,
  help,
  error,
  suffix,
  extra,
  children,
}: {
  id: string;
  label: string;
  help: string;
  error: string | undefined;
  suffix: string;
  extra?: string | null;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="relative">
        {children}
        {suffix && (
          <span aria-hidden className="pointer-events-none absolute inset-y-0 right-3.5 flex items-center text-caption text-ink-2">
            {suffix}
          </span>
        )}
      </div>
      {error ? (
        <p id={`${id}-error`} className="flex items-start gap-1.5 text-sm text-late-ink [overflow-wrap:anywhere]">
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          {error}
        </p>
      ) : (
        <p id={`${id}-help`} className="text-caption text-ink-2">
          {help}
        </p>
      )}
      {extra && <p className="text-sm font-medium text-ink">{extra}</p>}
    </div>
  );
}
