//! The French text of the emails: the one place in the API where words shown
//! to a user are written.

/// ASCII only, with the code first, so that a phone's notification shows it.
#[must_use]
pub fn verification_subject(code: &str) -> String {
    format!("{code} est ton code Lamsid")
}

#[must_use]
pub fn verification_body(code: &str, valid_minutes: i64) -> String {
    format!(
        "Pour vérifier ton adresse e-mail, saisis ce code dans Lamsid :\n\
         \n\
         {code}\n\
         \n\
         Il est valable {valid_minutes} minutes. Si tu n'as pas créé de compte Lamsid, \
         ignore ce message.\n"
    )
}
