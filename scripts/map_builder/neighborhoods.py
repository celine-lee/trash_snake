"""Manhattan neighborhood from grid street + avenue numbers (baked onto edges at build)."""


def neighborhood_for(street: int, avenue: int) -> str:
    """Simple north/south + east/west bands for the wide-core play area."""
    st = max(0, int(street))
    av = max(1, int(avenue))

    if st >= 110:
        return "Harlem"
    if st >= 96:
        return "Upper East Side" if av <= 5 else "Upper West Side"
    if st >= 59:
        if av >= 9:
            return "Upper West Side"
        if av <= 4:
            return "Upper East Side"
        return "Midtown"
    if st >= 57 and av >= 7:
        return "Columbus Circle"
    if st >= 34:
        if av >= 9:
            return "Hell's Kitchen"
        if av <= 4:
            return "Murray Hill"
        return "Midtown"
    if st >= 32 and av <= 7:
        return "Koreatown"
    if st >= 23:
        if av >= 7:
            return "Chelsea"
        if av <= 3:
            return "Gramercy"
        return "Flatiron District"
    if st >= 14:
        if av >= 7:
            return "Chelsea"
        if av <= 4:
            return "East Village"
        return "Greenwich Village"
    if st >= 11:
        if av >= 7:
            return "West Village"
        if av <= 4:
            return "East Village"
        return "Greenwich Village"
    return "Manhattan"
