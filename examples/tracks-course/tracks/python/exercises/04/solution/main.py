from dataclasses import dataclass


@dataclass(frozen=True)
class Document:
    id: int
    status: str

    @property
    def approved(self):
        return self.status == 'approved'
