// The builder's format knobs for a template's opening knobs, as `formatStagesFor` takes them (the unpicked-knob defaults the builder opens at).
import type { FormatKnobValues } from "@/lib/division-builder/format-choice";
import type { TemplateKnobs } from "@/lib/format-templates";

export function formatKnobs(k: TemplateKnobs): FormatKnobValues {
  return { ...k, standingsCarry: "none", thirdPlace: "shared", bracketReset: true };
}
