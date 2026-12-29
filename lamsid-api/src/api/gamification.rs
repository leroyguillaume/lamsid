use aide::axum::{ApiRouter, routing::get_with};
use axum::{Json, extract::State};
use chrono::{DateTime, NaiveDate, Utc};
use schemars::JsonSchema;
use serde::Serialize;
use sqlx::PgConnection;
use uuid::Uuid;

use super::{
    AppState, TAG_GAMIFICATION, daily_quizzes::CourseCategory, error::AppError, extract::Session,
};

/// The fixed list of badges.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, JsonSchema, sqlx::Type)]
#[serde(rename_all = "snake_case")]
#[sqlx(type_name = "text", rename_all = "snake_case")]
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
    /// 50 for the first pass of a section, 10 for each later pass of it, and 10
    /// a day for passing the daily quiz of a category.
    pub xp: u64,
    pub streak: StreakResponse,
    /// Every badge, awarded or not, in a fixed order.
    pub badges: Vec<BadgeResponse>,
    /// The categories whose daily quiz has earned XP.
    pub daily_quizzes: Vec<DailyQuizRewardResponse>,
}

#[derive(Debug, Serialize, JsonSchema, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct DailyQuizRewardResponse {
    pub category: CourseCategory,
    /// The latest device day the category's daily quiz earned its XP.
    pub last_rewarded_date: NaiveDate,
}

/// The latest run of consecutive device days with at least one finished
/// attempt at a quiz, daily ones included. The client shows 0 when `lastDate` is before its yesterday.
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

const BADGES: [Badge; 5] = [
    Badge::FirstSectionPassed,
    Badge::FirstCourseCompleted,
    Badge::TenSectionsPassed,
    Badge::SevenDayStreak,
    Badge::ThirtyDayStreak,
];

async fn get_gamification(
    State(state): State<AppState>,
    session: Session,
) -> Result<Json<GamificationResponse>, AppError> {
    let mut tx = state.pool.begin().await?;
    let xp: i64 = sqlx::query_scalar(
        "SELECT coalesce(sum(xp_awarded), 0)::bigint FROM ( \
             SELECT xp_awarded FROM quiz_attempts WHERE user_id = $1 \
             UNION ALL \
             SELECT xp_awarded FROM daily_quiz_attempts WHERE user_id = $1 \
         ) AS attempts",
    )
    .bind(session.user_id)
    .fetch_one(&mut *tx)
    .await?;
    let days = attempt_days(&mut tx, session.user_id).await?;
    let awarded: Vec<(Badge, DateTime<Utc>)> =
        sqlx::query_as("SELECT badge, awarded_at FROM user_badges WHERE user_id = $1")
            .bind(session.user_id)
            .fetch_all(&mut *tx)
            .await?;
    let daily_quizzes: Vec<DailyQuizRewardResponse> = sqlx::query_as(
        "SELECT category, max(local_date) AS last_rewarded_date FROM daily_quiz_attempts \
         WHERE user_id = $1 AND xp_awarded > 0 GROUP BY category ORDER BY category",
    )
    .bind(session.user_id)
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    let (streak_days, last_date) = latest_run(&days);
    Ok(Json(GamificationResponse {
        xp: u64::try_from(xp).unwrap_or_default(),
        streak: StreakResponse {
            days: streak_days,
            last_date,
        },
        badges: BADGES
            .iter()
            .map(|badge| BadgeResponse {
                badge: *badge,
                awarded_at: awarded
                    .iter()
                    .find(|(awarded, _)| awarded == badge)
                    .map(|(_, at)| *at),
            })
            .collect(),
        daily_quizzes,
    }))
}

/// The device days with at least one finished attempt, most recent first.
async fn attempt_days(conn: &mut PgConnection, user_id: Uuid) -> Result<Vec<NaiveDate>, AppError> {
    Ok(sqlx::query_scalar(
        "SELECT local_date FROM quiz_attempts WHERE user_id = $1 \
         UNION \
         SELECT local_date FROM daily_quiz_attempts WHERE user_id = $1 \
         ORDER BY local_date DESC",
    )
    .bind(user_id)
    .fetch_all(&mut *conn)
    .await?)
}

/// The length and the last day of the run of consecutive days that ends on
/// the most recent one; `days` is sorted most recent first, without repeats.
fn latest_run(days: &[NaiveDate]) -> (u32, Option<NaiveDate>) {
    let Some(last) = days.first() else {
        return (0, None);
    };
    let length = 1 + days
        .windows(2)
        .take_while(|pair| pair[0].pred_opt() == Some(pair[1]))
        .count();
    (u32::try_from(length).unwrap_or(u32::MAX), Some(*last))
}

/// The length of the longest run of consecutive days; `days` is sorted
/// most recent first, without repeats.
fn longest_run(days: &[NaiveDate]) -> usize {
    let mut longest = usize::from(!days.is_empty());
    let mut current = longest;
    for pair in days.windows(2) {
        if pair[0].pred_opt() == Some(pair[1]) {
            current += 1;
            longest = longest.max(current);
        } else {
            current = 1;
        }
    }
    longest
}

/// Awards the badges the user's record now earns and they do not hold yet.
///
/// # Errors
///
/// Fails when the database does.
pub async fn award_badges(conn: &mut PgConnection, user_id: Uuid) -> Result<(), AppError> {
    // A first pass earns 50 XP, and its attempt outlives the section: counting
    // them counts every section passed, deleted ones included.
    let sections_passed: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM quiz_attempts WHERE user_id = $1 AND xp_awarded = 50",
    )
    .bind(user_id)
    .fetch_one(&mut *conn)
    .await?;
    let course_completed: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT FROM enrollments WHERE user_id = $1 AND completed_at IS NOT NULL)",
    )
    .bind(user_id)
    .fetch_one(&mut *conn)
    .await?;
    let longest = longest_run(&attempt_days(conn, user_id).await?);
    let earned: Vec<Badge> = [
        (Badge::FirstSectionPassed, sections_passed >= 1),
        (Badge::FirstCourseCompleted, course_completed),
        (Badge::TenSectionsPassed, sections_passed >= 10),
        (Badge::SevenDayStreak, longest >= 7),
        (Badge::ThirtyDayStreak, longest >= 30),
    ]
    .into_iter()
    .filter_map(|(badge, earned)| earned.then_some(badge))
    .collect();
    for badge in earned {
        let awarded = sqlx::query(
            "INSERT INTO user_badges (user_id, badge) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        )
        .bind(user_id)
        .bind(badge)
        .execute(&mut *conn)
        .await?
        .rows_affected();
        if awarded > 0 {
            tracing::info!(%user_id, ?badge, "badge awarded");
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn days(dates: &[&str]) -> Vec<NaiveDate> {
        dates.iter().map(|date| date.parse().unwrap()).collect()
    }

    #[test]
    fn counts_the_run_ending_on_the_latest_day() {
        let dates = days(&["2026-12-10", "2026-12-09", "2026-12-08", "2026-12-05"]);
        assert_eq!(latest_run(&dates), (3, Some(dates[0])));
        assert_eq!(latest_run(&[]), (0, None));
    }

    #[test]
    fn finds_the_longest_run_anywhere() {
        let dates = days(&[
            "2026-12-10",
            "2026-11-30",
            "2026-11-29",
            "2026-11-28",
            "2026-11-20",
        ]);
        assert_eq!(longest_run(&dates), 3);
        assert_eq!(longest_run(&dates[..1]), 1);
        assert_eq!(longest_run(&[]), 0);
    }

    #[test]
    fn counts_a_run_across_a_month_end() {
        let dates = days(&["2027-03-01", "2027-02-28"]);
        assert_eq!(latest_run(&dates).0, 2);
    }
}
