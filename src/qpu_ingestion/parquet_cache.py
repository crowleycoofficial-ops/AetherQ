"""
Stockage local haute performance au format Apache Parquet.
Supporte la compression Snappy et le partitionnement par processeur et date.
"""

from pathlib import Path
from typing import List
import pandas as pd
import pyarrow as pa
import pyarrow.parquet as pq


class QPUSeriesParquetCache:
    """Gestionnaire de cache colonne pour séries temporelles massives."""

    def __init__(self, base_storage_dir: str = "./qpu_data_lake") -> None:
        self.storage_path = Path(base_storage_dir)
        self.storage_path.mkdir(parents=True, exist_ok=True)

    def write_time_series(
        self, backend_id: str, series_name: str, timestamps: List[float], values: List[float]
    ) -> Path:
        """Écrit une table de séries temporelles compressée avec métadonnées."""
        df = pd.DataFrame({"timestamp": timestamps, "metric_value": values})
        table = pa.Table.from_pandas(df)
        file_path = self.storage_path / f"{backend_id}_{series_name}.parquet"
        pq.write_table(table, file_path, compression="snappy")
        return file_path

    def read_time_series(self, backend_id: str, series_name: str) -> pd.DataFrame:
        """Charge une série temporelle en mémoire vive avec débit élevé."""
        file_path = self.storage_path / f"{backend_id}_{series_name}.parquet"
        if not file_path.exists():
            raise FileNotFoundError(f"Fichier introuvable : {file_path}")
        return pq.read_table(file_path).to_pandas()
