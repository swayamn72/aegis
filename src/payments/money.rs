// The offer quote rounds each fee to whole rupees before conversion to paise.
pub const PLAYER: i64 = 5;
pub const SELLER: i64 = 15;

pub fn fee(price: i64, percent: i64) -> i64 {
    (price * percent + 50) / 100
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Split {
    pub total: i64,
    pub price: i64,
    pub player_fee: i64,
    pub seller_fee: i64,
    pub coach_share: i64,
    pub aegis_fee: i64,
    pub gst_in_fee: i64,
}

pub fn split(price_rupees: i64) -> Split {
    let price = price_rupees * 100;
    let player_fee = fee(price_rupees, PLAYER) * 100;
    let seller_fee = fee(price_rupees, SELLER) * 100;
    let aegis_fee = player_fee + seller_fee;
    Split {
        total: price + player_fee,
        price,
        player_fee,
        seller_fee,
        coach_share: price - seller_fee,
        aegis_fee,
        gst_in_fee: (aegis_fee * 18 + 59) / 118,
    }
}

#[derive(Debug, Clone, Copy)]
pub struct Booking {
    pub split: Split,
    pub units_total: i32,
    pub units_done: i32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Event {
    PlayerCancelEarly,
    PlayerCancelLate,
    CoachCancel,
    ReportUpheld,
    SlotGone,
    PlayerNoShow,
    ReportDismissed,
    Completed,
    PartlyDelivered,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Outcome {
    pub player_refund: i64,
    pub coach_share: i64,
    pub aegis_keeps: i64,
}

// Slot and clock are Unix seconds. Compare whole hours against 24.
pub fn hours_before(slot: i64, now: i64) -> i64 {
    slot.saturating_sub(now).div_euclid(3600)
}

impl Event {
    pub fn player_cancel(slot: i64, now: i64) -> Self {
        if hours_before(slot, now) >= 24 {
            Self::PlayerCancelEarly
        } else {
            Self::PlayerCancelLate
        }
    }
}

pub fn refund_for(event: Event, booking: Booking) -> Outcome {
    use Event::*;
    let s = booking.split;
    let (coach_share, aegis_keeps) = match event {
        PlayerCancelEarly => (0, s.player_fee),
        PlayerCancelLate => {
            let held = s.price - s.price / 2;
            let seller_part = fee(held, SELLER);
            (held - seller_part, s.player_fee + seller_part)
        }
        CoachCancel | ReportUpheld | SlotGone => (0, 0),
        PlayerNoShow | ReportDismissed | Completed => (s.coach_share, s.aegis_fee),
        PartlyDelivered => {
            let d = i64::from(booking.units_done);
            let n = i64::from(booking.units_total);
            assert!((0..n).contains(&d));
            (s.coach_share * d / n, s.aegis_fee * d / n)
        }
    };
    Outcome {
        player_refund: s.total - coach_share - aegis_keeps,
        coach_share,
        aegis_keeps,
    }
}

#[cfg(test)]
mod tests {
    use super::{Event::*, *};

    #[test]
    fn offer_rounding_and_tax() {
        assert_eq!(
            split(100),
            Split {
                total: 10500,
                price: 10000,
                player_fee: 500,
                seller_fee: 1500,
                coach_share: 8500,
                aegis_fee: 2000,
                gst_in_fee: 305,
            }
        );
        let s = split(51);
        assert_eq!((s.player_fee, s.seller_fee), (300, 800));
        let booking = Booking {
            split: s,
            units_done: 1,
            units_total: 3,
        };
        assert_eq!(
            refund_for(PlayerCancelLate, booking),
            Outcome {
                player_refund: 2550,
                coach_share: 2167,
                aegis_keeps: 683,
            }
        );
        assert_eq!(
            refund_for(PartlyDelivered, booking),
            Outcome {
                player_refund: 3601,
                coach_share: 1433,
                aegis_keeps: 366,
            }
        );
    }

    #[test]
    fn cancellation_boundary() {
        let cancel = |seconds: i64| Event::player_cancel(123 + seconds, 123);
        assert_eq!(cancel(86401), PlayerCancelEarly);
        assert_eq!(cancel(86400), PlayerCancelEarly);
        assert_eq!(cancel(86399), PlayerCancelLate);
        assert_eq!(cancel(-1), PlayerCancelLate);
    }

    #[test]
    fn every_outcome_accounts_for_every_paisa() {
        for price in [50, 51, 99, 100, 101, 999, 12345, 50000] {
            let s = split(price);
            assert_eq!(s.total, s.coach_share + s.aegis_fee);
            assert_eq!(s.price, price * 100);
            assert_eq!(s.total, s.price + s.player_fee);
            for n in 1..=20 {
                for d in 0..n {
                    let booking = Booking {
                        split: s,
                        units_done: d,
                        units_total: n,
                    };
                    for event in [
                        PlayerCancelEarly,
                        PlayerCancelLate,
                        CoachCancel,
                        ReportUpheld,
                        SlotGone,
                        PlayerNoShow,
                        ReportDismissed,
                        Completed,
                        PartlyDelivered,
                    ] {
                        let o = refund_for(event, booking);
                        assert!(o.player_refund >= 0 && o.coach_share >= 0 && o.aegis_keeps >= 0);
                        assert_eq!(o.player_refund + o.coach_share + o.aegis_keeps, s.total);
                        let expected = match event {
                            PlayerCancelEarly => (s.price, 0),
                            PlayerCancelLate => {
                                (s.price / 2, s.price / 2 - fee(s.price / 2, SELLER))
                            }
                            CoachCancel | ReportUpheld | SlotGone => (s.total, 0),
                            PlayerNoShow | ReportDismissed | Completed => (0, s.coach_share),
                            PartlyDelivered => {
                                let earned = |a: i64| a * i64::from(d) / i64::from(n);
                                (
                                    s.total - earned(s.coach_share) - earned(s.aegis_fee),
                                    earned(s.coach_share),
                                )
                            }
                        };
                        assert_eq!((o.player_refund, o.coach_share), expected);
                    }
                }
            }
        }
    }
}
