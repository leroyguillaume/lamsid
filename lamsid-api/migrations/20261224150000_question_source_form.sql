-- The form of its source letter a `text_to_audio` question shows. Null shows
-- the source's own text.
ALTER TABLE questions
ADD COLUMN source_form text,
ADD CONSTRAINT questions_source_form_check CHECK (
    source_form IS NULL
    OR (
        source_form IN ('initial', 'medial', 'final')
        AND kind = 'text_to_audio'
        AND source_element_kind = 'letter'
    )
);
