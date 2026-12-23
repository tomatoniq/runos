from fastapi import FastAPI

from app.auth.routes import router as auth_router
from app.intervals.routes import router as intervals_router
from app.wrapped.routes import router as wrapped_router


app = FastAPI(
    title="Running OS API",
    version="0.1.0",
)

app.include_router(auth_router)
app.include_router(intervals_router)
app.include_router(wrapped_router)


@app.get("/health")
def health():
    return {"status": "ok"}
