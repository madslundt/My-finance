"""Built-in suggestions for statement descriptions. Household rules stay literal."""

import re
import unicodedata

# Match complete words by default. Allow compounds and truncated names explicitly.
# Order matters for e.g. pharmacies in supermarkets and restaurants in theme parks.
_PATTERNS = {
    "Health & care": (
        r"matas|^normal|normal danmark|louis nielsen|\w*apotek\w*|farmacia|"
        r"tandlaeg\w*|kiroprakt\w*|\w*hospitalet|frisoer\w*|helsemin|biovea|helsebixen\w*|iherb"
    ),
    "Home & utilities": (
        r"jysk(?! bank)|grundejerforening\w*|vindstoed|fjernv\w*|harald nyborg|"
        r"nettolager|soe?strene grene|ikea|andel energi|bauhaus|hofor|"
        r"jem (?:og )?fix|silvan|biltema|plantorama|imerco|kop (?:og )?kande|"
        r"isenkram|ilva|sit ?n sleep|filterhuset|sinnerup|davidsen|xl byg"
    ),
    "Kids & toys": (
        r"coolshop|oenskeboern|^br|legebyen|legekaeden|baby ?sam|boerneloppen|"
        r"legetoej|legeakademiet|lekia|toystore|boernenes kartel|smartkidz"
    ),
    "Groceries": (
        r"netto|rema ?1000|lidl(?:\d+\w*)?|foetex|meny|bilka|coop(?:365\w*)?|365 ?discount|"
        r"^365(?= [a-z])|mad cooperativet|kvickly|"
        r"(?:super ?|dagli ?)?brugsen|fdb superbr|spar|nemlig|7 ?eleven|"
        r"\w*slagter\w*|aldi|irma|fakta|loevbjerg|min koebmand|abc (?:super)?lavpris|"
        r"supermarked|lalandia \w+ supermar|frugt (?:og )?groent|inco cc|"
        r"slikland|slikskoven|slikbilen|sukkerland|slik mix|bordershop|"
        r"ica (?:maxi|kvantum|stormarknad|supermarket|naera)|willys|city gross"
    ),
    "Dining & takeaway": (
        r"lagkagehuse?t|\w*bager(?:i|en|iet)?|kondit(?:or\w*)?|patisserie|emmerys|"
        r"det gyldne broed|kjers broed|for emma|espresso house|joe ?(?:and ?)?the ?juice|"
        r"bk|infoteria|mcd\w*|mc donald\w*|sunset|bone ?s|"
        r"flammen|dej|saigon|restaurant\w*|ristorante|\w*cafe(?:en|teria)?|bistro|"
        r"wolt|just ?eat|uber ?eats|take ?away|\w*pizz\w*|churros|\w*sushi\w*|"
        r"burger(?:s|licious)?|steffs place|chop ?chop|thai(?! airways)|wok|wokamok|kebab\w*|"
        r"subway|madklubben|dalle valle|jensens boefhus|parma pasta|sen street|"
        r"det groe?nne koe?k\w*|reffen|mad og drikke|mad og kaffe|\w*spisehus\w*|"
        r"poe?lse(?:drengene|vogn)|proud mary|the munch pit|bodega|pub|oelbar|"
        r"poolbaren|ismageriet|ismejeri|isbod|isbar|donut factory"
    ),
    "Transport": (
        r"brobizz|dsb|voi dk|shell|clever a s|motoropkraevning|bike ?shop|rejsekort|"
        r"easy ?park|circle k|ok benzin|okq8|uno x|q park|parkering|parking|asfinag|"
        r"thansen|autocenter|tesla motors|storebaeltsforbindelsen|scandlines|"
        r"molslinjen|bornholmslinjen|roedby ?puttgarden|uber|taxa|metro service"
    ),
    "Shopping": (
        r"name it|h m|^hm$|hm (?:dk|se)\d+|vero moda|"
        r"jack (?:and )?jones|only stores|kappahl|lindex|next online|skechers|"
        r"sports?master|sport ?24|intersport|sportigan|stadium outlet|spejder sport|"
        r"skoringen|paw sko|bestseller|menswear|nordform(?:store)?|pilgrim|"
        r"pakke dk|proshop|amazon(?! prime video)|amzn mktp|zalando|magasin|fyndmagasinet|elgiganten|"
        r"computersalg|aliexpress|humac|bog (?:og )?ide|partyland|flying tiger|"
        r"basic more|panduro|neye|kaufmann|ditur|dansk outlet"
    ),
    "Leisure": (
        r"ticketmaster|place2book|billetsalg|\w*legeland\w*|\w*muse(?:um\w*|et)|"
        r"teater|nordisk film|^nfb|biograf\w*|zoologisk have|zoo k(?:oe|o)?benhavn|"
        r"tivoli(?:park)?|legoland|lego house|lalandia|sommerland|bonbon ?land|"
        r"safaripark|seawest attraktioner|experimentarium|smukfest|junibacken|"
        r"sea life|hermans hule|steam games|\w*padel|idraetscenter|puregym|fitness world"
    ),
    "Subscriptions": (
        r"apple com bill|spotify|netflix|youtube|disney ?plus|hbo max|viaplay|"
        r"amazon prime video|chatgpt|microsoft 365|visma dinero|tv 2 play|mofibo"
    ),
    "Phone & internet": r"^mobilepay 3$|yousee|telenor|telia|hiper|oister|telmore|eesy",
    "Municipal fees": r"kommune|affald og genbru\w*",
    "Memberships": r"fag og arbejde|fagforening\w*|a kasse|kontingent",
    "Insurance": r"\w*forsikring\w*|tryg",
    "Travel": (
        r"airbnb|booking com|\w*hotel\w*|norwegian air\w*|feriepark|camping|"
        r"resort|apelviken|destination apelvike|pearl seaways|spies a s|"
        r"tropical islands?|piani di clodia|thai airways"
    ),
}
_RULES = [
    (category, re.compile(rf"\b(?:{pattern})\b"))
    for category, pattern in _PATTERNS.items()
]
_DANISH = str.maketrans({"æ": "ae", "ø": "oe", "å": "aa"})


def builtin_category(merchant):
    # The comma usually separates the merchant from its location on card statements.
    name = unicodedata.normalize("NFC", merchant.partition(",")[0]).casefold()
    name = name.translate(_DANISH).replace("é", "e")
    text = re.sub(r"[\W_]+", " ", name).strip()
    for category, pattern in _RULES:
        if pattern.search(text):
            return category
    return "Uncategorised"
