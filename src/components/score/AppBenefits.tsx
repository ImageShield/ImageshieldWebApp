/** What the app gives a flow b visitor: on the number step, and again once they're in. */
export const APP_BENEFITS = [
  "Why you've gotten your score",
  "Recommendations on how to improve your score and your online safety",
  "Actions you can take right now to better protect yourself and your family",
] as const;

export function AppBenefits({ labelledBy }: { labelledBy: string }) {
  return (
    <ul aria-labelledby={labelledBy} className="mt-3 flex flex-col gap-2">
      {APP_BENEFITS.map((item) => (
        <li key={item} className="flex items-start gap-3 text-[14px] leading-[21px] text-ink">
          <span
            aria-hidden
            className="mt-[2px] flex size-[17px] shrink-0 items-center justify-center rounded-full bg-brand/10 text-brand"
          >
            <svg viewBox="0 0 12 12" className="size-[9px]" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M2.5 6.5 5 9l4.5-6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
          {item}
        </li>
      ))}
    </ul>
  );
}
