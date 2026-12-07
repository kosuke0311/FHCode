"""Use Freehand's browser sign-in and plan-scoped credential store."""
import sys

from freehand.runtime import auth


def main():
    store = auth.Store()
    if store.has_login():
        try:
            store.access_token()
            print("Freehand is signed in to ChatGPT.")
            return
        except auth.NeedLogin:
            pass

    account, _ = auth.login(store)
    if not account.get("plan_usage"):
        raise auth.AuthError("Plan usage was not granted. Open FHCode アカウント from Start (FHCode.exe --accounts) and select ChatGPT to grant access.")
    print("Freehand is signed in to ChatGPT.")


if __name__ == "__main__":
    try:
        main()
    except (auth.AuthError, OSError) as error:
        sys.exit(str(error))
