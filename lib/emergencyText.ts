/** הודעת החירום על ביקורת אמת שמתקיימת במקום אחר — אותו נוסח במסך (תצוגה מקדימה), בוואטסאפ וב-SMS. המקום נכתב בלי "ישיבת"; האות ב׳ נוספת אוטומטית (אור יהודה → באור יהודה) */
export const EMERGENCY_MAX = 60;

export function cleanPlace(p: string): string {
  return String(p || '').replace(/\s+/g, ' ').trim().slice(0, EMERGENCY_MAX);
}

export function emergencyText(place: string): string {
  return `שימו לב, ביקורת אמת מתקיימת כרגע ב${cleanPlace(place)}.\nיש לשמור על ערנות גבוהה וזמינות.\n\nבברכה,\nמזכירות הישיבה הגבוהה`;
}
