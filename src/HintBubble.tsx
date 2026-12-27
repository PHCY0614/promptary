import { useLocale } from "./i18n";

/** 按鈕下方的一次性新功能氣泡；外層需為 relative，由呼叫端決定何時顯示、關閉後如何記住。 */
export default function HintBubble({ text, onDismiss }: { text: string; onDismiss?: () => void }) {
  const { t } = useLocale();
  return (
    <div role="status" className="absolute right-0 top-full z-40 mt-2 flex items-center gap-1 whitespace-nowrap rounded-lg bg-accent py-1.5 pl-3 pr-1 text-xs font-medium text-on-accent shadow-xl">
      <span aria-hidden="true" className="absolute -top-1 right-4 h-2 w-2 rotate-45 bg-accent" />
      {text}
      <button type="button" aria-label={t.close} onClick={onDismiss} className="px-1.5 leading-none opacity-70 hover:opacity-100">×</button>
    </div>
  );
}
