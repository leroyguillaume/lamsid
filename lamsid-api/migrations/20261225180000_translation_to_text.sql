-- A `translation_to_text` question shows its source's translation; its choices
-- are Arabic texts. Like `translation_to_audio`, it cannot ask about a letter.
ALTER TABLE questions
DROP CONSTRAINT questions_kind_check,
DROP CONSTRAINT questions_translation_source_check,
ADD CONSTRAINT questions_kind_check CHECK (
    kind IN (
        'audio_to_text',
        'text_to_audio',
        'text_to_translation',
        'audio_to_translation',
        'translation_to_audio',
        'translation_to_text'
    )
),
ADD CONSTRAINT questions_translation_source_check CHECK (
    kind NOT IN ('translation_to_audio', 'translation_to_text')
    OR source_element_kind <> 'letter'
);
