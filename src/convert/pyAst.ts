/** Python code that prints a program's syntax tree and comments as JSON. It uses Python's own parser. */
export const DUMP = `
import ast as _ast, io as _io, json as _json, tokenize as _tokenize

def _dump(node):
    if isinstance(node, _ast.AST):
        out = {"type": type(node).__name__}
        if hasattr(node, "lineno"):
            out["line"], out["end"] = node.lineno, node.end_lineno
        for field in node._fields:
            # An except block has a field called "type", which is our own key too.
            out["catches" if field == "type" else field] = _dump(getattr(node, field, None))
        if isinstance(node, _ast.Constant):
            out["kind"] = type(node.value).__name__
            if isinstance(node.value, int) and not isinstance(node.value, bool):
                out["value"] = str(node.value)
            if isinstance(node.value, float):
                out["value"] = repr(node.value)
        return out
    if isinstance(node, list):
        return [_dump(item) for item in node]
    if node is None or isinstance(node, (str, int, bool)):
        return node
    return str(node)

def _tree(source):
    try:
        tree = _dump(_ast.parse(source))
    except SyntaxError as error:
        return _json.dumps({"error": error.msg, "line": error.lineno or 1})
    comments = [
        {"line": token.start[0], "text": token.string.lstrip("#").strip()}
        for token in _tokenize.generate_tokens(_io.StringIO(source).readline)
        if token.type == _tokenize.COMMENT and not token.string.startswith("#!")
    ]
    return _json.dumps({"tree": tree, "comments": comments})
`;
