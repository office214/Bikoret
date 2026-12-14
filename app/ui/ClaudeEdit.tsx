'use client';
// The small floating button (bottom-left) for the secretariat: a request to change this app goes straight to Claude,
// which edits the app and deploys it. It opens the Claude app's composer pill at the bottom of the screen. Typed or dictated:
// the phone records quietly (no system beep, like the Claude app) and ביקורת transcribes it with its Gemini key; otherwise the browser's own dictation. Shown only to whoever the server lets in (the admins).
import { useEffect, useRef, useState } from 'react';

type Status = { ready: boolean; setup?: boolean; voice?: boolean };
type Rec = { stop: () => void; start: () => void; lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null; onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null };

const ORANGE = '#C96442';
const CLAUDE = '#DE6845';   // the orange of Claude's icon
const MS = 280;              // open/close animation
const btn: React.CSSProperties = { border: 0, borderRadius: 12, padding: '9px 14px', font: 'inherit', fontWeight: 700, cursor: 'pointer' };
const field: React.CSSProperties = { width: '100%', boxSizing: 'border-box', border: '1px solid #d9ddd8', borderRadius: 12, padding: '10px 12px', font: 'inherit', fontSize: 15, background: '#fafaf8', color: 'inherit', outline: 'none' };
const round: React.CSSProperties = { border: 0, width: 36, height: 36, borderRadius: 999, display: 'grid', placeItems: 'center', padding: 0, cursor: 'pointer', flex: 'none', transition: 'background .2s, color .2s, opacity .2s, transform .15s' };

/** Claude's symbol, traced from the official icon (symbol only — no frame) */
export const Spark = ({ size = 22 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 330 331" aria-hidden="true"><path fill={CLAUDE} d="M 87.7 1.0 C 84.1 3.2, 76 15.1, 76 18.4 C 76 25.8, 79.1 33.4, 89.8 51.3 C 110.5 86.1, 129.2 120.1, 128.2 121.1 C 127.2 122.1, 92.9 97.3, 64.8 75.2 C 50.7 64.1, 48.2 62.8, 40.2 62.2 L 33.9 61.7 29.4 66.6 C 24.8 71.4, 24.8 71.5, 25.5 77 C 27.1 90.0, 26.8 89.8, 91.5 133.0 C 129.9 158.6, 131.3 159.6, 130.2 161.3 C 129.7 162.2, 127.2 162.1, 100 159.5 C 73.9 157.0, 8.3 152.9, 6.3 153.6 C -0.5 156.0, -1.5 161.3, 3.5 167.6 C 9.1 174.4, 13.7 174.8, 102.5 177.5 C 136.1 178.5, 136.7 179.1, 116 190.6 C 43.5 231.0, 34 237.6, 34 248 C 34 254.3, 39.0 257.3, 48.3 256.6 L 56.2 256.0 99.5 227.9 C 123.4 212.4, 143.3 199.9, 143.9 200.1 C 144.4 200.3, 141.7 204.3, 137.8 209 C 125.9 223.2, 79.7 282.7, 76.2 288.2 C 72.1 294.7, 71.8 300.1, 75.3 302.5 C 79.4 305.1, 83.3 305.8, 86.6 304.5 C 92.5 302.0, 113.7 277.2, 134.9 247.9 C 164.1 207.7, 164.3 207.5, 162.1 217.8 C 161.5 220.5, 160.3 227.6, 159.4 233.6 C 158.5 239.6, 155.1 257.5, 151.8 273.5 C 143.2 315.2, 143.4 314.1, 144.9 317.9 C 146.6 321.9, 150.1 326.2, 154.0 329.0 L 156.9 331.0 162.5 328.4 C 171.0 324.4, 170.5 326.2, 175.0 278.9 C 180.4 220.8, 180.3 221.9, 181.5 221.8 C 182.0 221.8, 186.7 228.9, 192.0 237.6 C 213.0 272.7, 234.8 303.5, 239.1 304.3 C 244.5 305.4, 248.4 305.0, 251.7 302.9 C 256.0 300.3, 256.3 299.3, 255.5 290.3 L 254.8 282.7 235.9 254.3 C 225.5 238.7, 217 225.2, 217 224.4 C 217 222.2, 218.8 223.7, 239 240.9 C 259.4 258.5, 286.3 279, 288.9 279 C 291.2 279, 294.8 275.4, 295.6 272.3 C 296.9 267.1, 294.3 264.3, 261 234.0 C 220.7 197.4, 215.3 192, 219.0 192 C 219.6 192, 241.0 196.9, 266.5 203.0 L 312.8 214.1 321.1 209.8 C 329.4 205.5, 329.5 205.4, 329.8 201.2 C 330.1 197.1, 329.8 196.6, 323.7 190.5 C 314.8 181.6, 313.6 181.4, 251 178.9 C 224.8 177.9, 216.0 176.9, 221 175.6 C 234.1 172.1, 259.8 166.2, 280.0 162.0 C 322.3 153.2, 323.2 152.9, 327.0 146.6 C 331.0 140.1, 329.4 135.4, 322.0 132.0 L 316.9 129.6 305.7 131.3 C 299.5 132.3, 280.0 136.0, 262.2 139.5 C 226.8 146.6, 228 146.4, 228 144.8 C 228 140.7, 247.2 113.0, 271.3 82.5 C 288.0 61.3, 289.7 48.8, 277.3 39.0 C 265.1 29.4, 249.3 43.2, 204.3 102.2 C 188.9 122.4, 189.1 122.8, 196.0 86.2 C 209.6 14.4, 209.6 14.4, 198.5 7.5 L 193.8 4.6 189.2 7.0 C 180.2 11.8, 177.8 18.3, 175.5 44.1 C 174.6 54.2, 173.2 69.0, 172.4 77 C 170.7 93.0, 168.0 121.7, 168.0 123.8 C 167.9 127.3, 165.6 123.6, 163.0 115.9 C 161.4 111.3, 155.1 97.8, 148.9 86 C 137.5 64.1, 129.3 46.9, 117.9 21.2 C 114.5 13.3, 110.5 5.8, 109.2 4.5 C 105.5 0.7, 91.9 -1.3, 87.7 1.0" /></svg>
);
/** the word "Claude" in the logo's own lettering */
export const Wordmark = ({ height = 12 }: { height?: number }) => (
  <svg height={height} width={height * 1214 / 288} viewBox="0 0 1214 288" aria-label="Claude" role="img"><path fill="currentColor" fillRule="evenodd" d="M 329.5 1.0 C 328.4 1.4, 324.3 2.7, 320.5 3.9 C 316.6 5.0, 306.5 8.0, 298 10.5 C 289.4 13.1, 281.4 15.4, 280.2 15.7 C 277.2 16.4, 276.1 18.7, 276.7 22.8 C 277.2 25.9, 277.8 26.4, 285.8 30.1 C 290.6 32.2, 296.0 34.7, 298 35.7 L 301.5 37.5 301.7 144.5 C 302.0 254.8, 302.0 256.1, 298.0 261.2 C 296.0 263.7, 286.8 267.1, 278.7 268.4 L 275 269.0 275 276.4 C 275 282.2, 275.3 283.9, 276.5 284.3 C 278.6 285.1, 366.3 285.1, 368.4 284.3 C 369.6 283.9, 370 282.2, 370 276.4 C 370 268.2, 370.6 268.9, 361.5 267.4 C 355.4 266.5, 348.7 263.2, 346.5 260.2 C 344.5 257.5, 344.5 255.9, 344.5 128.7 L 344.5 -0 338 0.0 C 334.4 0.1, 330.6 0.5, 329.5 1.0 M 980.5 1.0 C 979.4 1.4, 975.3 2.8, 971.5 3.9 C 962.8 6.4, 937.9 13.8, 932.5 15.4 C 928.6 16.6, 928.4 16.8, 928.1 21.3 L 927.8 26.0 934.6 29.0 C 938.4 30.7, 943.9 33.3, 947 34.7 L 952.5 37.5 952.7 70.4 C 952.9 88.6, 952.8 104.0, 952.5 104.7 C 952.1 105.7, 950.5 105.2, 946.2 103.1 C 927.0 93.4, 909.4 91.3, 885.0 95.6 C 853.6 101.3, 828.3 122.2, 814.7 153.9 C 797.9 192.7, 804.8 240.6, 830.8 265.7 C 842.0 276.5, 847.9 279.6, 871 286.4 C 877.8 288.5, 898.6 288.1, 907 285.7 C 922.5 281.4, 933.9 274.9, 945.4 263.7 C 948.7 260.6, 951.7 258, 952.2 258 C 952.6 258, 952.7 264.7, 952.3 273 L 951.6 288 957.9 288 C 961.4 288, 966.3 287.3, 968.8 286.5 C 973.3 285.0, 990.7 281.6, 1010 278.4 C 1024.2 276.0, 1023.1 277.0, 1022.7 268.2 L 1022.5 260.5 1013.2 259.3 C 1003.7 258.0, 999.1 255.9, 996.9 251.9 C 996.3 250.7, 995.9 208.3, 996 126.2 C 996.0 58.2, 996.0 1.9, 996.0 1.2 C 995.9 -0.2, 983.7 -0.4, 980.5 1.0 M 131 7.9 C 87.6 11.2, 45.8 35.2, 23.5 69.7 C 14.0 84.5, 5.1 107.1, 2.9 122.2 C 2.3 126.2, 1.4 130.8, 0.9 132.5 C -0.2 136.6, -0.2 161.8, 0.9 168.9 C 1.4 171.9, 2.4 177.6, 3.0 181.5 C 11.1 229.4, 47.3 268.0, 97.5 281.8 C 137.4 292.8, 196.5 288.6, 237.2 271.9 C 250.7 266.3, 250.3 266.7, 251.8 253.8 C 252.5 247.5, 253.5 239.1, 254.0 235 C 256.6 214.0, 257.9 199.5, 257.1 198.7 C 256.6 198.2, 252.5 198.0, 248.0 198.2 L 239.7 198.5 235.8 207.5 C 230.2 220.3, 230.1 220.6, 224.1 229.7 C 207.0 255.8, 179.5 267.2, 141.5 263.9 C 85.3 259.1, 52.1 212.6, 52.0 138.7 C 51.9 84.8, 68.6 53.3, 106 37.1 C 126.8 28.0, 161.3 27.9, 181 36.8 C 202.4 46.6, 213.0 58.7, 225.8 88.2 L 227.9 93.0 236.7 92.7 L 245.5 92.5 245.1 78 C 244.9 70.0, 244.5 56.5, 244.1 48.0 L 243.5 32.5 239.3 29.7 C 232.2 25.0, 221.7 20.2, 209.3 16.1 C 198.5 12.6, 194.6 11.7, 178 9.0 C 169.7 7.6, 142.9 7.1, 131 7.9 M 453 94.8 C 430.7 98.4, 415.8 105.3, 407.0 116.2 C 397.8 127.5, 395.6 140.6, 401.0 151.5 C 405.2 159.9, 406.1 160.2, 422.4 158.4 C 440.2 156.4, 439.8 156.6, 438.8 149.3 C 436.6 131.1, 439.1 122.2, 448.3 116.5 C 455.6 112.0, 472.3 112.1, 482.0 116.6 C 496.4 123.3, 503.5 137.2, 503.5 158.8 L 503.5 171.2 499.5 172.4 C 493.5 174.3, 468.0 181.8, 464 182.9 C 462.0 183.5, 454.8 185.7, 448 187.8 C 441.1 190.0, 432.1 192.7, 428 193.9 C 409.4 199.4, 398.6 206.7, 393.1 217.5 C 384.7 233.9, 387.1 255.8, 399.0 270.7 C 411.3 286.2, 439.5 292.5, 462.1 284.9 C 475.2 280.5, 485.5 274.9, 492.5 268.3 C 496.0 265.0, 503.9 258.6, 504.8 258.2 C 505.2 258.1, 507.1 261.5, 509.1 265.7 C 513.5 274.9, 520.0 282.0, 527.2 285.5 C 533.6 288.5, 548.3 289.0, 554.7 286.4 C 572.6 278.8, 580.5 272.8, 579.4 267.5 C 577.8 260.0, 576.4 258.8, 570.7 259.7 C 555.9 261.9, 550.6 259.0, 547.4 246.8 C 546.3 242.6, 546.0 232.1, 546.0 197 C 545.9 143.2, 545.5 139.1, 537.3 123.5 C 524.9 99.8, 491.9 88.6, 453 94.8 M 632 93.9 C 629.5 94.3, 618.7 95.8, 608 97.3 C 597.2 98.8, 585.3 100.6, 581.5 101.3 L 574.5 102.5 574.5 109.9 L 574.5 117.3 583.1 119.5 C 603.1 124.5, 601.9 120.6, 601.9 183.6 C 602 248.1, 602.6 253.0, 612.6 268 C 617.1 274.7, 619.6 276.8, 629 281.6 C 648.5 291.7, 673.6 290.4, 696.5 278.0 C 704.3 273.9, 718.8 262.4, 721.5 258.3 C 724.5 253.7, 725.0 256.6, 724.3 272.5 L 723.6 288 730.4 288 C 734.1 288, 737.9 287.5, 738.9 287.0 C 739.9 286.5, 743.1 285.6, 746.1 285.1 C 749.0 284.6, 758.7 282.8, 767.5 281.1 C 776.3 279.5, 785.6 277.8, 788.3 277.4 C 794.8 276.5, 796 275.0, 796 268.0 C 796 260.9, 795.4 260.4, 786.5 259.5 C 782.6 259.1, 777.6 258.0, 775.3 257.0 C 767.3 253.5, 767.8 258.5, 768.1 171.7 C 768.3 102.0, 768.2 94.5, 766.7 93.6 C 765.2 92.6, 722.2 98.0, 705 101.3 L 698.5 102.5 698.1 107.9 C 697.6 116.9, 698.0 117.4, 705.5 118.7 C 714.4 120.2, 720.7 123.5, 723.1 127.9 C 724.8 131.2, 725 134.6, 725 184.5 L 725 237.6 722.2 240.1 C 718.6 243.5, 704.0 252, 701.8 252 C 700.8 252, 699.8 252.3, 699.5 252.8 C 698.3 254.8, 686.1 257.3, 677.5 257.4 C 661.6 257.5, 651.8 251.8, 646.8 239.2 C 644.5 233.5, 644.4 233.1, 644.1 181 C 644.0 150.3, 644.3 121.6, 644.9 112.1 C 646.3 91.5, 646.4 91.7, 632 93.9 M 1120 94.1 C 1079.8 97.4, 1047.8 123.4, 1037.3 161.5 C 1034.0 173.3, 1033.2 202.3, 1035.9 215.5 C 1042.9 250.8, 1070.2 280.0, 1101.2 285.5 C 1103.3 285.9, 1105.2 286.6, 1105.5 287.1 C 1106.4 288.5, 1137.4 288.1, 1142.8 286.6 C 1170.7 278.3, 1177.2 274.9, 1191 261.0 C 1199.9 252.0, 1207.1 240.4, 1210.5 229.6 C 1211.4 226.8, 1212.6 223.5, 1213.1 222.3 C 1215.3 217.9, 1213.9 215.6, 1208.0 214.0 L 1202.6 212.6 1200.5 215.4 C 1165.8 263.7, 1098.5 262.6, 1078.0 213.5 C 1072.4 200.0, 1072.3 200.3, 1085.8 196.9 C 1090.0 195.8, 1101.3 192.4, 1111 189.3 C 1134.1 182.0, 1132.7 182.4, 1146.5 178.4 C 1153.1 176.5, 1160.3 174.3, 1162.5 173.5 C 1164.7 172.7, 1169.8 171.1, 1174 169.9 C 1193.9 164.0, 1204.2 160.5, 1204.6 159.4 C 1204.9 158.7, 1204.1 154.8, 1202.9 150.8 C 1191.4 111.6, 1160.8 90.7, 1120 94.1 M 896 115.3 C 886.4 116.8, 875.9 122.3, 868.0 130.1 C 847.9 149.6, 843.1 196.2, 858.0 227.4 C 872.9 258.6, 915.1 266.7, 945.7 244.2 L 953.0 238.9 952.7 192.7 L 952.4 146.5 950.0 140.5 C 942.0 121.3, 920.9 111.4, 896 115.3 M 1107.4 118.9 C 1096.4 121.5, 1081.8 133.3, 1076.4 144.1 C 1070.8 155.0, 1067.5 180.1, 1071.3 181.5 C 1072.1 181.8, 1080.8 179.5, 1090.6 176.4 C 1100.4 173.3, 1109.8 170.4, 1111.5 170.0 C 1113.1 169.5, 1119.9 167.5, 1126.5 165.4 C 1133.1 163.3, 1143.2 160.2, 1149 158.4 C 1160.4 154.8, 1160.1 155.2, 1158.1 147.8 C 1155.3 136.9, 1147.1 127.0, 1136.0 121.1 C 1130.0 117.8, 1116.2 116.8, 1107.4 118.9 M 491.5 193.1 C 476.2 197.8, 449.0 207.0, 444.3 209.1 C 435.7 212.9, 431.3 221.8, 432.2 233.7 C 434.3 262.5, 464.4 268.6, 496 246.6 L 503.5 241.4 503.5 216.0 C 503.5 199.9, 503.1 190.5, 502.5 190.3 C 501.9 190.2, 497 191.4, 491.5 193.1" /></svg>
);
const Mic = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
  </svg>
);
const Up = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
);
const Stop = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="3" fill="currentColor" /></svg>
);
const X = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
);

/** a link's secrets (key=, t=, token=) never leave the page */
const pageNow = () => location.pathname + location.search.replace(/([?&](?:t|key|token|k)=)[^&#]+/gi, '$1…') + location.hash;
const BARS = 28;
const toB64 = (b: Blob) => new Promise<string>((ok, no) => { const f = new FileReader(); f.onload = () => ok(String(f.result).split(',')[1] || ''); f.onerror = no; f.readAsDataURL(b); });

// above: a bottom bar (CSS selector) the button sits above, when it's on screen
export default function ClaudeEdit({ endpoint = '/api/claude-edit', only, above }: { endpoint?: string; only?: string[]; above?: string }) {
  const [st, setSt] = useState<Status | null>(null);
  const [open, setOpen] = useState(false);      // wanted state
  const [shown, setShown] = useState(false);    // mounted (stays through the closing animation)
  const [vis, setVis] = useState(false);        // drives the transition
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  const [rec, setRec] = useState(false);
  const [txing, setTxing] = useState(false);    // transcribing the quiet recording
  const [levels, setLevels] = useState<number[]>([]);
  const [setup, setSetup] = useState({ url: '', token: '' });
  const [lift, setLift] = useState(0);
  const [tabbed, setTabbed] = useState(false);   // יש לשונית Claude בסרגל למטה — אז אין כפתור צף
  const recRef = useRef<Rec | null>(null);
  const mr = useRef<{ r: MediaRecorder; stream: MediaStream; ctx: AudioContext; raf: number } | null>(null);
  const after = useRef<'keep' | 'send' | 'cancel'>('keep');   // what ending the recording does (like the Claude app: ✕ / ■ / ↑)
  const base = useRef('');                                       // the text before this recording, for ✕
  const textNow = useRef('');
  const ta = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (only && !only.some((p) => location.pathname.startsWith(p))) return;
    fetch(endpoint, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((j) => {
      if (!j) return;
      setSt(j);
      (window as unknown as { __ceReady?: boolean }).__ceReady = true;
      dispatchEvent(new Event('claude-edit:ready'));     // הלשונית "Claude" בסרגל למטה מופיעה
    }).catch(() => {});
  }, [endpoint]);
  // לחיצה על הלשונית "Claude" פותחת / סוגרת את החלון
  useEffect(() => {
    const t = () => setOpen((o) => !o);
    addEventListener('claude-edit:toggle', t); return () => removeEventListener('claude-edit:toggle', t);
  }, []);
  useEffect(() => { dispatchEvent(new CustomEvent('claude-edit:state', { detail: open })); }, [open]);
  // mount → next frame slide in; slide out → unmount
  useEffect(() => {
    if (open) { setShown(true); const f = requestAnimationFrame(() => requestAnimationFrame(() => setVis(true))); return () => cancelAnimationFrame(f); }
    setVis(false); stopAll(true);
    const t = setTimeout(() => setShown(false), MS); return () => clearTimeout(t);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (vis && st?.ready) setTimeout(() => ta.current?.focus(), MS); }, [vis, st?.ready]);
  useEffect(() => { if (err) setErr(''); }, [text, setup.url, setup.token]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const el = ta.current; if (el) { el.style.height = 'auto'; el.style.height = Math.min(el.scrollHeight, 168) + 'px'; } }, [text, shown, rec]);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    addEventListener('keydown', k); return () => removeEventListener('keydown', k);
  }, [open]);
  useEffect(() => {
    if (!above || !st) return;
    const m = () => {
      const el = document.querySelector(above); const h = el ? Math.max(0, innerHeight - el.getBoundingClientRect().top) : 0; setLift((x) => (x === h ? x : h));
      const tb = !!document.querySelector('[data-claude-tab]'); setTabbed((x) => (x === tb ? x : tb));
    };
    m(); const t = setInterval(m, 800); addEventListener('resize', m);
    return () => { clearInterval(t); removeEventListener('resize', m); };
  }, [above, st]);
  textNow.current = text;
  if (!st) return null;

  const SR = typeof window !== 'undefined' ? ((window as unknown as Record<string, unknown>).SpeechRecognition || (window as unknown as Record<string, unknown>).webkitSpeechRecognition) as (new () => Rec) | undefined : undefined;
  const quiet = !!st.voice && typeof window !== 'undefined' && typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
  const canTalk = quiet || !!SR;

  // end the recording: ✕ throws away what was said, ■ keeps it in the box, ↑ keeps it and sends
  function stopAll(cancel: boolean, how: 'keep' | 'send' = 'keep') {
    after.current = cancel ? 'cancel' : how;
    if (recRef.current) {
      const r = recRef.current; recRef.current = null; r.onresult = null; r.stop(); setRec(false);
      if (cancel) setText(base.current);
      else if (how === 'send') send(textNow.current);
    }
    const m = mr.current;
    if (m && m.r.state !== 'inactive') m.r.stop();
  }
  // quiet recording (like the Claude app): MediaRecorder + a live waveform, then the server transcribes
  async function record() {
    let stream: MediaStream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
    catch { setErr('אין הרשאה למיקרופון בדפדפן'); return; }
    const mime = ['audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported?.(t)) || '';
    const r = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    const ctx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    const an = ctx.createAnalyser(); an.fftSize = 512; ctx.createMediaStreamSource(stream).connect(an);
    const buf = new Uint8Array(an.fftSize);
    const hist: number[] = []; let last = 0;
    const tick = (t: number) => {
      if (t - last > 70) {
        last = t; an.getByteTimeDomainData(buf);
        let sum = 0; for (const v of buf) sum += (v - 128) ** 2;
        hist.push(Math.min(1, Math.sqrt(sum / buf.length) / 40)); if (hist.length > BARS) hist.shift();
        setLevels([...hist]);
      }
      if (mr.current) mr.current.raf = requestAnimationFrame(tick);
    };
    const chunks: Blob[] = [];
    r.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    // live text while still talking: every few seconds the audio so far is transcribed again (one request at a time; slower after an error)
    const pre = text.trim() ? text.trim() + ' ' : '';
    let gap = 3500, next = Date.now() + 2500, inflight = false;
    const liveT = setInterval(async () => {
      if (inflight || Date.now() < next || !chunks.length || mr.current?.r !== r) return;
      inflight = true;
      try {
        const blob = new Blob(chunks.slice(), { type: r.mimeType || mime || 'audio/webm' });
        const j = await post({ action: 'transcribe', audio: await toB64(blob), mime: blob.type, partial: true });
        if (mr.current?.r === r && j.text) setText(pre + j.text);
        gap = 3500;
      } catch { gap = Math.min(gap * 2, 15000); }
      inflight = false; next = Date.now() + gap;
    }, 250);
    r.onstop = async () => {
      clearInterval(liveT);
      const m = mr.current; mr.current = null;
      if (m) { cancelAnimationFrame(m.raf); m.stream.getTracks().forEach((x) => x.stop()); m.ctx.close().catch(() => {}); }
      setRec(false); setLevels([]);
      const how = after.current;
      if (!m || how === 'cancel' || !chunks.length) return;
      setTxing(true);
      try {
        const blob = new Blob(chunks, { type: r.mimeType || mime || 'audio/webm' });
        const j = await post({ action: 'transcribe', audio: await toB64(blob), mime: blob.type });
        const full = pre + (j.text || '');
        setText(full);
        setTxing(false);
        if (how === 'send') send(full);
      } catch (e) { setErr((e as Error).message); setTxing(false); }
    };
    mr.current = { r, stream, ctx, raf: requestAnimationFrame(tick) };
    base.current = text; after.current = 'keep';
    r.start(1000); setRec(true);   // 1s pieces, so the live text has audio to work on
    setTimeout(() => { if (mr.current?.r === r && r.state !== 'inactive') r.stop(); }, 4 * 60_000);   // cap: 4 minutes
  }
  function talk() {
    if (rec) { stopAll(false); return; }
    if (quiet) { record(); return; }
    if (!SR) return;
    const r = new SR();
    r.lang = 'he-IL'; r.continuous = true; r.interimResults = true;
    base.current = text;
    const pre = text.trim() ? text.trim() + ' ' : '';
    r.onresult = (e) => { let s = ''; for (let i = 0; i < e.results.length; i++) s += e.results[i][0].transcript; setText(pre + s); };
    r.onend = () => {
      if (recRef.current !== r) { setRec(false); return; }
      // the browser ended it by itself (a pause) – carry on from the text so far
      const pre2 = textNow.current.trim() ? textNow.current.trim() + ' ' : '';
      r.onresult = (e) => { let s = ''; for (let i = 0; i < e.results.length; i++) s += e.results[i][0].transcript; setText(pre2 + s); };
      try { r.start(); } catch { recRef.current = null; setRec(false); }
    };
    r.onerror = (e) => { setRec(false); if (e.error === 'not-allowed' || e.error === 'service-not-allowed') setErr('אין הרשאה למיקרופון בדפדפן'); };
    try { r.start(); recRef.current = r; setRec(true); } catch { setRec(false); }
  }
  async function post(body: unknown) {
    const r = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'השליחה נכשלה');
    return j;
  }
  async function send(t = text) {
    if (!t.trim() || busy) return;
    setBusy(true); setErr('');
    try {
      const j = await post({ text: t, page: pageNow(), device: innerWidth < 700 ? 'phone' : 'desktop', width: innerWidth });
      setSent(j.url || ''); setText('');
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }
  async function save() {
    setBusy(true); setErr('');
    try { await post({ action: 'setup', url: setup.url, token: setup.token }); setSt({ ...st!, ready: true }); setSetup({ url: '', token: '' }); }
    catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }

  const bottom = lift ? lift + 8 : 'calc(10px + env(safe-area-inset-bottom))';
  const ease = `${MS}ms cubic-bezier(.22,.9,.3,1)`;
  const pill: React.CSSProperties = { background: '#fff', color: '#1d2420', borderRadius: 26, boxShadow: '0 10px 36px -10px rgba(20,30,25,.42), 0 0 0 1px rgba(20,30,25,.07)', padding: '10px 12px 8px', direction: 'rtl' };
  const live = quiet && rec;   // the waveform replaces the text while recording quietly
  return (
    <>
      <style>{`@keyframes ce-pulse{0%,100%{box-shadow:0 0 0 0 rgba(201,100,66,.45)}50%{box-shadow:0 0 0 7px rgba(201,100,66,0)}}
        @keyframes ce-dots{0%,80%,100%{opacity:.25}40%{opacity:1}}
        .ce-fab{transition:transform .15s,opacity ${MS}ms}.ce-fab:active{transform:scale(.92)}.ce-r:active{transform:scale(.9)}
        .ce-ta::placeholder{color:#9aa19c}@media print{.ce-fab,.ce-card{display:none!important}}`}</style>
      {shown && (
        <>
          {/* a light veil; a tap outside closes, like leaving the composer */}
          <div onClick={() => setOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 94, background: 'rgba(20,30,25,.18)', opacity: vis ? 1 : 0, transition: `opacity ${ease}` }} />
          <div className="ce-card" role="dialog" aria-label="תיקון באפליקציה"
            style={{ position: 'fixed', zIndex: 95, left: 10, right: 10, bottom, maxWidth: 560, margin: '0 auto', fontSize: 15, display: 'grid', gap: 8,
              transformOrigin: 'bottom left', transform: vis ? 'none' : 'translateY(24px) scale(.94)', opacity: vis ? 1 : 0, transition: `transform ${ease}, opacity ${ease}` }}>
            {sent !== null ? (
              <div style={{ ...pill, padding: 14 }}>
                <p style={{ margin: '0 0 10px' }}>נשלח ✓ – Claude עובד על זה. כשיסיים זה יעלה לבד לאוויר (בערך שתי דקות אחרי).</p>
                <div style={{ display: 'flex', gap: 8 }}>
                  {sent && <a href={sent} target="_blank" rel="noreferrer" style={{ ...btn, background: ORANGE, color: '#fff', textDecoration: 'none' }}>לצפייה בעבודה</a>}
                  <button type="button" onClick={() => setSent(null)} style={{ ...btn, background: '#eef0ec', color: 'inherit' }}>בקשה נוספת</button>
                  <button type="button" onClick={() => setOpen(false)} style={{ ...btn, background: 'transparent', color: '#7a827d', marginInlineStart: 'auto' }}>סגירה</button>
                </div>
              </div>
            ) : !st.ready ? (
              <div style={{ ...pill, padding: 14 }}>
                {st.setup ? (
                  <div style={{ display: 'grid', gap: 8 }}>
                    <p style={{ margin: 0, fontSize: 14, color: '#5c6660' }}>חיבור חד־פעמי: מדביקים את הכתובת והטוקן של ה-API trigger מ-claude.ai/code/routines.</p>
                    <input dir="ltr" style={field} value={setup.url} onChange={(e) => setSetup({ ...setup, url: e.target.value })} placeholder="https://api.anthropic.com/v1/claude_code/routines/trig_…/fire" />
                    <input dir="ltr" type="password" autoComplete="off" style={field} value={setup.token} onChange={(e) => setSetup({ ...setup, token: e.target.value })} placeholder="sk-ant-oat01-…" />
                    {err && <p style={{ margin: 0, color: '#b42318', fontSize: 14 }}>{err}</p>}
                    <button type="button" disabled={busy || !setup.url || !setup.token} onClick={save} style={{ ...btn, background: ORANGE, color: '#fff', opacity: busy || !setup.url || !setup.token ? 0.5 : 1 }}>{busy ? 'שומר…' : 'שמירה'}</button>
                  </div>
                ) : <p style={{ margin: 0 }}>החיבור לקלוד עוד לא הוגדר – מגדירים אותו פעם אחת בשירותי המזכירות (בכפתור הזה שם).</p>}
              </div>
            ) : (
              <>
                {err && <div style={{ ...pill, padding: '8px 14px', color: '#b42318', fontSize: 14 }}>{err}</div>}
                {/* the composer pill */}
                <div style={pill}>
                  {live && text.trim() && (
                    <div ref={(el) => { if (el) el.scrollTop = el.scrollHeight; }} style={{ fontSize: 16, lineHeight: 1.45, padding: '6px 4px 0', maxHeight: 168, overflowY: 'auto', whiteSpace: 'pre-wrap' }}>{text}</div>
                  )}
                  {live ? (
                    <div aria-label="מקליט" style={{ height: text.trim() ? 30 : 44, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 3, direction: 'ltr' }}>
                      {Array.from({ length: BARS }, (_, i) => { const v = levels[i - (BARS - levels.length)] ?? 0;
                        return <span key={i} style={{ width: 3, borderRadius: 3, background: ORANGE, height: 4 + v * 34, opacity: v ? 1 : 0.25, transition: 'height 70ms linear' }} />; })}
                    </div>
                  ) : (
                    <textarea ref={ta} className="ce-ta" rows={1} value={text} onChange={(e) => setText(e.target.value)} maxLength={4000} placeholder={txing ? 'מתמלל…' : 'מה לתקן במסך הזה?'}
                      onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send(); }}
                      style={{ width: '100%', boxSizing: 'border-box', border: 0, outline: 'none', resize: 'none', background: 'transparent', color: 'inherit', font: 'inherit', fontSize: 16, lineHeight: 1.45, padding: '6px 4px', minHeight: 44, maxHeight: 168, overflowY: 'auto', display: 'block' }} />
                  )}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4 }}>
                    {rec ? (
                      // recording, like the Claude app: ✕ (right) throws it away · ■ keeps the text · ↑ sends
                      <button type="button" className="ce-r" onClick={() => stopAll(true)} aria-label="ביטול ההקלטה" title="ביטול – מוחק את מה שנאמר" style={{ ...round, background: '#eef0ec', color: '#5c6660' }}><X /></button>
                    ) : <span style={{ display: 'flex', paddingInlineStart: 4 }}><Spark size={18} /></span>}
                    <span style={{ flex: 1, fontSize: 12, color: '#9aa19c', overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>
                      {rec ? 'מקליט…' : txing ? <>מתמלל<span style={{ animation: 'ce-dots 1.2s infinite' }}>…</span></> : 'המסך והמכשיר נשלחים עם הבקשה'}
                    </span>
                    {rec ? (
                      <button type="button" className="ce-r" onClick={() => stopAll(false)} aria-label="עצירה – הטקסט נשאר לעריכה" title="עצירה – הטקסט נשאר לעריכה"
                        style={{ ...round, background: '#1d2420', color: '#fff', animation: 'ce-pulse 1.4s infinite' }}><Stop /></button>
                    ) : canTalk && !txing && (
                      <button type="button" className="ce-r" onClick={talk} aria-label="הקלטה" title="הקלטה" style={{ ...round, background: 'transparent', color: '#5c6660' }}><Mic /></button>
                    )}
                    <button type="button" className="ce-r" disabled={busy || txing || (!rec && !text.trim())} onClick={() => (rec ? stopAll(false, 'send') : send())} aria-label="שליחה לקלוד" title="שליחה לקלוד"
                      style={{ ...round, background: ORANGE, color: '#fff', opacity: busy || txing || (!rec && !text.trim()) ? 0.35 : 1 }}><Up /></button>
                  </div>
                </div>
              </>
            )}
          </div>
        </>
      )}
      {!tabbed && <button type="button" className="ce-fab" onClick={() => setOpen((o) => !o)} aria-label="תיקון באפליקציה עם Claude" title="תיקון באפליקציה עם Claude"
        style={{ position: 'fixed', zIndex: 95, left: lift ? 4 : 12, bottom: lift ? lift - 34 : 'calc(12px + env(safe-area-inset-bottom))', width: lift ? 28 : 38, height: lift ? 28 : 38, borderRadius: '50%', border: 0, display: 'grid', placeItems: 'center',
          background: 'transparent', padding: 0, color: CLAUDE, filter: 'drop-shadow(0 1px 2px rgba(20,30,40,.25))', cursor: 'pointer', opacity: vis ? 0 : 1, pointerEvents: shown ? 'none' : undefined }}>
        <Spark size={lift ? 18 : 22} />
      </button>}
    </>
  );
}
