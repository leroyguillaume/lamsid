use aide::axum::{ApiRouter, routing::get_with};
use axum::Json;
use chrono::{DateTime, NaiveDate, Utc};
use schemars::JsonSchema;
use serde::Serialize;

use super::{AppState, TAG_GAMIFICATION, error::AppError, extract::Session, not_implemented};

/// The fixed list of badges.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Badge {
    FirstSectionPassed,
    FirstCourseCompleted,
    TenSectionsPassed,
    SevenDayStreak,
    ThirtyDayStreak,
}

#[derive(Debug, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct GamificationResponse {
    /// 50 for the first pass of a section, 10 for each later pass of it.
    pub xp: u64,
    pub streak: StreakResponse,
    /// Every badge, awarded or not, in a fixed order.
    pub badges: Vec<BadgeResponse>,
}

/// The latest run of consecutive device days with at least one finished
/// quiz attempt. The client shows 0 when `lastDate` is before its yesterday.
#[derive(Debug, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct StreakResponse {
    pub days: u32,
    pub last_date: Option<NaiveDate>,
}

#[derive(Debug, Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct BadgeResponse {
    pub badge: Badge,
    /// Null while the badge is not awarded. A badge, once awarded, is kept.
    pub awarded_at: Option<DateTime<Utc>>,
}

pub fn routes() -> ApiRouter<AppState> {
    ApiRouter::new().api_route(
        "/v1/users/me/gamification",
        get_with(get_gamification, |op| {
            op.id("getGamification")
                .tag(TAG_GAMIFICATION)
                .summary("Get the caller's XP, streak and badges")
        }),
    )
}

async fn get_gamification(_session: Session) -> Result<Json<GamificationResponse>, AppError> {
    not_implemented().await
}
