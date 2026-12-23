/** הודעת החירום על ביקורת אמת שנראית בישיבה אחרת — אותו נוסח במסך (תצוגה מקדימה) ובשרת */
export const EMERGENCY_MAX = 60;

export function cleanPlace(p: string): string {
  return String(p || '').replace(/\s+/g, ' ').trim().slice(0, EMERGENCY_MAX);
}

/** withWord: "בישיבת X" (ברירת מחדל) או רק X כמו שנכתב */
export function emergencyText(place: string, withWord = true): string {
  const p = cleanPlace(place);
  const where = withWord ? `בישיבת ${p.replace(/^ב?ישיבת\s+/, '')}` : p;
  return `שימו לב, ביקורת אמת נראית כרגע ${where}.\nיש לשמור על ערנות גבוהה וזמינות.\n\nבברכה,\nמזכירות הישיבה הגבוהה`;
}
