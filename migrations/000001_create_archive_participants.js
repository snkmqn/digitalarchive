exports.up = (pgm) => {
    pgm.createTable("archive_participants", {
        id: "id",

        session_id: {
            type: "text",
            notNull: true,
            unique: true
        },

        name: {
            type: "text",
            notNull: true
        },

        surname: {
            type: "text",
            notNull: true
        },

        birth_year: {
            type: "integer",
            notNull: true
        },

        city_country: {
            type: "text",
            notNull: true
        },

        goal: {
            type: "text"
        },

        message: {
            type: "text"
        },

        photo_path: {
            type: "text"
        },

        photo_thumb_path: {
            type: "text"
        },

        latitude: {
            type: "double precision"
        },

        longitude: {
            type: "double precision"
        },

        created_at: {
            type: "timestamptz",
            notNull: true,
            default: pgm.func("now()")
        },

        updated_at: {
            type: "timestamptz",
            notNull: true,
            default: pgm.func("now()")
        }
    });

    pgm.createIndex(
        "archive_participants",
        ["name", "surname", "birth_year", "city_country"],
        {
            name: "idx_archive_participants_search"
        }
    );
};

exports.down = (pgm) => {
    pgm.dropTable("archive_participants");
};