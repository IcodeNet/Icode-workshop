from dataclasses import dataclass


@dataclass(frozen=True)
class Document:
    id: int
    status: str

    @property
    def approved(self):
        # TODO: True when the status is 'approved'
        return None
