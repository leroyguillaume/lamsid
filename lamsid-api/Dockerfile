# Built from the repository root, which holds the Cargo workspace:
# docker build --file lamsid-api/Dockerfile .

# renovate: datasource=crate depName=cargo-chef
ARG CARGO_CHEF_VERSION=0.1.78

FROM rust:1.100.1-alpine3.24@sha256:32e43b6a08f287871bc66c9ef95d5e0f6cb5e0db05a6aad97f35c3fea831a0e7 AS chef
ARG CARGO_CHEF_VERSION
RUN cargo install cargo-chef --locked --version "${CARGO_CHEF_VERSION}"
WORKDIR /usr/local/src/lamsid

FROM chef AS planner
COPY Cargo.toml Cargo.lock ./
COPY lamsid-api/ lamsid-api/
RUN cargo chef prepare --recipe-path recipe.json

FROM chef AS builder
COPY --from=planner /usr/local/src/lamsid/recipe.json recipe.json
RUN cargo chef cook --release --locked --recipe-path recipe.json
COPY Cargo.toml Cargo.lock ./
COPY lamsid-api/ lamsid-api/
RUN cargo build --release --locked --bin lamsid-api

# musl links statically: the binary needs no libc, only the nonroot user
# (65532) the distroless image provides.
FROM gcr.io/distroless/static-debian13:nonroot@sha256:8ce6dd87e9823c5b48dcfb2c8604714ccb351ce59607327bcc4957448da279b5
COPY --from=builder /usr/local/src/lamsid/target/release/lamsid-api /usr/local/bin/lamsid-api
USER 65532:65532
EXPOSE 3000
HEALTHCHECK CMD ["/usr/local/bin/lamsid-api", "healthcheck"]
ENTRYPOINT ["/usr/local/bin/lamsid-api"]
CMD ["serve"]
