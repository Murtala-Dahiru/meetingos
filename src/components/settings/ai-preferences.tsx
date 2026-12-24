"use client";

import { saveAi } from "@/components/settings/client";
import { SettingsSection, SettingsSegments, SettingsSelect, SettingsToggle, useServerValue } from "@/components/settings/ui";

export interface AiPreferenceValues {
  responseLength: string;
  briefingStyle: string;
  language: string;
  memoryEnabled: boolean;
}
/** The names in their own language. The server keeps the same list (AI_LANGUAGES). */
const LANGUAGES = [["en", "English"], ["ar", "العربية"], ["de", "Deutsch"], ["es", "Español"], ["fr", "Français"], ["ha", "Hausa"], ["hi", "हिन्दी"], ["ig", "Igbo"], ["it", "Italiano"], ["ja", "日本語"], ["nl", "Nederlands"], ["pt", "Português"], ["sw", "Kiswahili"], ["yo", "Yorùbá"], ["zh", "中文"]].map(([value, label]) => ({ value: value!, label: label! }));

export function AiPreferenceSettings({ initial }: { initial: AiPreferenceValues }) {
  const [prefs, change] = useServerValue<AiPreferenceValues>({ responseLength: initial.responseLength, briefingStyle: initial.briefingStyle, language: initial.language, memoryEnabled: initial.memoryEnabled }, saveAi);
  return (
    <>
      <SettingsSection title="How it writes">
        <SettingsSegments id="answer-length" title="Answer length" description="How detailed the Copilot's answers are." value={prefs.responseLength} onChange={(responseLength) => void change({ responseLength })} options={[{ value: "concise", label: "Concise" }, { value: "standard", label: "Standard" }, { value: "detailed", label: "Detailed" }]} />
        <SettingsSegments id="briefing-style" title="Briefings and summaries" description="How briefs before a meeting and summaries after it are laid out." value={prefs.briefingStyle} onChange={(briefingStyle) => void change({ briefingStyle })} options={[{ value: "bullets", label: "Bullets" }, { value: "hybrid", label: "Mixed" }, { value: "narrative", label: "Text" }]} />
        <SettingsSelect id="ai-language" title="Language the AI writes in" description="Translations and replies in Communicate keep the language of the conversation." value={prefs.language} onChange={(language) => void change({ language })} options={LANGUAGES} />
      </SettingsSection>
      <SettingsSection title="What it may use">
        <SettingsToggle id="memory" title="Connected memory" description="Lets the Copilot look things up in your meetings, mail, calendar and contacts. If this is off, nothing is indexed and it says what it can't see." checked={prefs.memoryEnabled} onChange={(memoryEnabled) => void change({ memoryEnabled })} />
      </SettingsSection>
    </>
  );
}
