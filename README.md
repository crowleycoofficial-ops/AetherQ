# AETHER-Q

AETHER-Q is an experimental research software project exploring ingestion and analysis of scientific time-series and quantum-computing datasets. The repository includes a React interface, Python analysis modules, a server runtime and scientific regression scripts. It is a research prototype; a component's presence does not establish that a provider is connected or a scientific claim is independently validated.

## Repository guide

- `src/adapters/` and `src/qpu_ingestion/`: data adapters and provider-related interfaces.
- `src/chaos_pipeline/` and `src/nonstandard_channels/`: exploratory analysis modules.
- `src/server_runtime/` and `src/active_experiment_design/`: experimental orchestration and tests.
- `scripts/validate_science.py` and `scripts/run_offline_pipeline.py`: scientific validation and offline pipeline scripts.
- `data/raw/zenodo_15957274/`: dataset files; consult the upstream record and its rights before reuse.

## Development

`package.json` declares `npm run dev`, `npm run build` and `npm run lint`. Dependencies, external providers and any credentials must be configured according to the actual environment; do not commit secrets. These commands were not executed as part of this documentation change.

## Attribution and rights

François Mathieu · Lux Ferox Independent Research · [ORCID](https://orcid.org/0009-0008-9301-9793) · [Website](https://www.luxferox.eu/). No root license text was identified during this audit; dataset and third-party rights may differ. No new license is granted by this README.
