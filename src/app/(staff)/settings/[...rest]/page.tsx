import { notFound } from "next/navigation";

/** Anything under `/settings/...` has no page: the tabs live in the page's state. */
export default function SettingsSubpage() {
  notFound();
}
