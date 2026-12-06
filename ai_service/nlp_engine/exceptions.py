"""Custom exception hierarchy for the CareerAI NLP engine."""


class NLPEngineError(Exception):
    """Base exception for all CareerAI NLP engine errors."""


class InputValidationError(NLPEngineError, ValueError):
    """Raised when caller input fails type, emptiness, or schema checks."""


class SchemaValidationError(NLPEngineError):
    """Raised when an input or output payload fails shared JSON Schema validation."""


class TaxonomyError(NLPEngineError):
    """Raised when skills_taxonomy.json is missing, malformed, or violates invariants."""


class EmbeddingModelError(NLPEngineError):
    """Raised when the sentence-transformer embedding model cannot be loaded or invoked."""
