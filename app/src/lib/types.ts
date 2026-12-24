export type Me = {username: string; verified: boolean; adult: boolean; mascot?: string; photo?: string; payments?: string; paymentProvider?: string; inboxActivity?: boolean};
export type Kind = 'session' | 'match_pack' | 'monthly_plan' | 'weekly_plan' | 'gameplay_review';
export type Fees = {player: number; seller: number};
export type Listing = {
  id: string; tag: string; specialty?: string; language?: string; verified?: boolean; offer_game?: string;
  price: number; units?: number; slots?: number[]; fullyBooked?: boolean; rating?: string | number | null; reviewCount?: number;
};
export type Page = {coaches: Listing[]; fees: Fees; next?: string | null};
export type Offer = {
  id: string; kind: Kind; title: string; description?: string; game: string; format: string; units: number;
  valid_days: number; turnaround_days?: number | null; price: number; revision: number;
};
export type Detail = {
  profile: {id: string; tag: string; game?: string; specialty?: string; bio?: string; language?: string; achievement?: string; pro: boolean; verified: boolean};
  slots: number[]; fullSlots?: number[]; ordersFull?: boolean; fullyBooked: boolean;
  rating?: string | number | null; reviewCount: number; reviews: {tag: string; rating: number; text?: string}[];
  offers: Offer[]; fees: Fees; unitsCompleted: number;
};
export type Booking = {
  id: string; status: 'pending' | 'accepted' | 'declined' | 'cancelled' | 'expired' | 'completed';
  slot: number | null; price: number; player_fee?: number; title?: string; offer_kind?: Kind; game?: string; created: number;
  units_total: number; units_done: number;
  coach: string; player: string; coachVerified?: boolean; playerVerified?: boolean; incoming: boolean;
};
export type Message = {author: string; at: number; text: string};
export type Game = {slug: string; name: string};
