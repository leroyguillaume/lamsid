-- A `translation_to_audio` question shows its source's translation; its
-- choices are audios, like those of a `text_to_audio` one. A letter has no
-- translation to show.
ALTER TABLE questions
DROP CONSTRAINT questions_kind_check,
ADD CONSTRAINT questions_kind_check CHECK (
    kind IN (
        'audio_to_text',
        'text_to_audio',
        'text_to_translation',
        'audio_to_translation',
        'translation_to_audio'
    )
),
ADD CONSTRAINT questions_translation_source_check CHECK (
    kind <> 'translation_to_audio' OR source_element_kind <> 'letter'
);

ALTER TABLE choices
DROP CONSTRAINT choices_answer_check,
ADD CONSTRAINT choices_answer_check CHECK (
    CASE
        WHEN question_kind IN ('text_to_audio', 'translation_to_audio')
            THEN
                text IS NULL
                AND element_id IS NOT NULL
                AND element_kind IS NOT NULL
                AND element_kind <> 'text'
        ELSE
            text IS NOT NULL
            AND text <> ''
            AND element_id IS NULL
            AND element_kind IS NULL
    END
);
