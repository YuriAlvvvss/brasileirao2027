"""Motor probabilístico e simulador Monte Carlo para o Brasileirão Série A."""

import os

# Evita thrashing de threads do OpenBLAS em vetores pequenos (51 parâmetros do L-BFGS-B)
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
os.environ.setdefault("OMP_NUM_THREADS", "1")
os.environ.setdefault("MKL_NUM_THREADS", "1")

__version__ = "0.1.0"
