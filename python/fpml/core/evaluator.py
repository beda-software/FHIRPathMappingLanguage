from typing import Any, Optional

from fhirpathpy import Model
from fhirpathpy import Options as FPOptions
from fhirpathpy import evaluate as fhirpath_evaluate

from .core_types import Context, Evaluate, Resource


def make_evaluator(model: Optional[Model] = None, options: Optional[FPOptions] = None) -> Evaluate:
    """Builds the default evaluator, which compiles every expression on every evaluation."""

    def evaluate(resource: Resource, expression: str, context: Context) -> list[Any]:
        return fhirpath_evaluate(resource, expression, context, model, options)

    return evaluate
