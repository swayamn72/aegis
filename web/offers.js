export const kinds = {
  session:'🎯 Coaching session', weekly_plan:'📅 Weekly plan', monthly_plan:'🗓 Monthly plan',
  gameplay_review:'🎬 Gameplay review', match_pack:'🎮 Match pack',
};
export const formats = ['solo','duo','squad','team'];
export const focuses = ['aim','positioning','game_sense','communication','mindset','vod_review'];

export const money = value => '₹'+value.toLocaleString('en-IN');
export const fee = (price,percent) => Math.floor((price*percent+50)/100);
export function units(kind) {
  return kind==='match_pack'?'Matches':kind==='gameplay_review'?'Reviews':'Sessions';
}
export function tracker(order) {
  return units(order.offer_kind)+' '+order.units_done+' of '+order.units_total;
}
export function summary(f) {
  return [f.game,f.format,units(f.kind)+' × '+f.units,f.valid_days+' days',
    f.turnaround_days?'Feedback within '+f.turnaround_days+' days':''].filter(Boolean).join(' · ');
}
