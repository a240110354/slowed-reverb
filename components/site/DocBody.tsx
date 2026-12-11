// A legal document's body: the approved sections in their array order, each a
// calm reading section on the kit's prose measure, the FAQ closing the page.
// /privacy/, /terms/ and /cookies/ are drawn the same way, so they share this
// one renderer; the copy itself is each page's own content JSON.
import { Faq, Points, Section, inline } from "@/components/Layout";
import type { UiStrings } from "@/lib/ui-strings";

type CopyItem = { title?: string; body?: string };
type CopySection = { id?: string; title?: string; body?: string; items?: CopyItem[] };
type CopyFaq = { question?: string; answer?: string };

export function DocBody({
  sections,
  faq,
  strings,
}: {
  sections: CopySection[];
  faq: CopyFaq[];
  strings: UiStrings;
}) {
  return (
    <>
      {sections.map((section, index) => (
        <Section
          key={section.id ?? `doc-section-${index}`}
          id={section.id}
          title={section.title}
          lead={section.body ? inline(section.body) : undefined}
        >
          {section.items?.length ? (
            <Points items={section.items.map((item) => ({ title: item.title, text: item.body }))} />
          ) : null}
        </Section>
      ))}
      {faq.length ? (
        <Section id="faq" title={strings.faqHeading}>
          <Faq items={faq.map((entry) => ({ question: entry.question ?? "", answer: entry.answer ?? "" }))} />
        </Section>
      ) : null}
    </>
  );
}
