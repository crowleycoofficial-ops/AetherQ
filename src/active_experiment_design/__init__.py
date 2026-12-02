"""
Extension facultative AETHER-Q : Active Experiment Design.
Propose des configurations expérimentales par Q-learning tabulaire
sans jamais déclencher d'exécution matérielle autonome.
"""

from .agent import ActiveExperimentAgent, ExperimentAction, SCHEMA_VERSION

__all__ = [
    "ActiveExperimentAgent",
    "ExperimentAction",
    "SCHEMA_VERSION",
]
