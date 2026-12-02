"""
Moteur de Traduction Topo-Cognitif.
Convertit les invariants mathématiques et géométriques abstraits en concepts sémantiques intuitifs.
"""
from typing import Dict, Optional


class TopoCognitiveTranslator:
    """
    Traducteur sémantique basé sur une ontologie de correspondance
    entre la théorie du chaos, la TDA et des analogies physiques macroscopiques.
    """

    def __init__(self) -> None:
        self.semantic_lexicon = {
            "deterministic_chaos": {
                "math_trigger": "lambda_max > 0",
                "concept": "Mémoire non-locale persistante",
                "analogy": "Un courant sous-marin invisible qui guide des feuilles flottantes en surface selon un dessin fixe, malgré les remous du vent.",
                "implication": "Le système n'est pas aléatoire (thermique) ; il possède une structure informationnelle interne déterministe."
            },
            "persistent_cavity": {
                "math_trigger": "H1_max_persistence > threshold",
                "concept": "Canaux de couplage topologique",
                "analogy": "Des tunnels ou des vortex géométriques dans un espace à haute dimension qui relient des états quantiques en apparence indépendants.",
                "implication": "Existence potentielle d'un canal de transmission d'information insensible aux perturbations locales de décohérence."
            },
            "stochastic_noise": {
                "math_trigger": "lambda_max <= 0 and not anomalous_tda",
                "concept": "Décohérence thermique classique",
                "analogy": "De la statique pure sur un vieux poste radio à l'inter-station : agitation moléculaire brownienne sans cohérence.",
                "implication": "Aucun canal caché détecté ; le substrat se comporte strictement selon le modèle standard markovien de Lindblad."
            }
        }

    def translate_state_to_human(
        self, lambda_max: float, max_persistence: float, is_anomalous_tda: bool
    ) -> Dict[str, str]:
        """Génère un rapport de synthèse en clair et structuré pour l'opérateur humain."""
        is_chaos = lambda_max > 0.02
        secondary_key: Optional[str] = None

        if is_chaos and is_anomalous_tda:
            key = "deterministic_chaos"
            secondary_key = "persistent_cavity"
        elif is_chaos:
            key = "deterministic_chaos"
        else:
            key = "stochastic_noise"

        primary_entry = self.semantic_lexicon[key]

        report = {
            "concept_principal": primary_entry["concept"],
            "explication_intuitive": primary_entry["analogy"],
            "portée_physique": primary_entry["implication"],
            "lecture_metrique": f"Exposant de Lyapunov = {lambda_max:+.4f} s^-1 | Persistance topologique H1 = {max_persistence:.4f}",
        }

        if secondary_key:
            sec_entry = self.semantic_lexicon[secondary_key]
            report["concept_secondaire"] = sec_entry["concept"]
            report["analogie_secondaire"] = sec_entry["analogy"]

        return report
