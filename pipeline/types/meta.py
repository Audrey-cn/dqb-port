"""Read-only reader for IL2CPP game types: global-metadata.dat (v29) + GameAssembly.dll.

Everything the compiled game knows about its classes, fields, methods, enums and
constants is in two files of the original build, none of which executes here:

* ``DQB_Data/il2cpp_data/Metadata/global-metadata.dat`` -- names, type definitions,
  field / parameter / method tables, literal (const) field values.
* ``GameAssembly.dll`` (PE64) -- the ``Il2CppType`` table the metadata refers to by
  index. It is located by structure, not by signature: every type definition names
  the index of its own "byval" type, and that entry must point back at the
  definition. All type definitions must agree or the table is rejected.

Struct layouts are the metadata-v24.1 .. v29 ones and are validated at load time
(section sizes, token ranges, string ranges). Two of them differ from what the
IL2CPP headers of older versions suggest and were confirmed on this build:

* ``Il2CppParameterDefinition`` is ``{nameIndex, token, typeIndex}`` (token first).
* ``Il2CppGenericContainer`` is 8 bytes: ``{ownerIndex, type_argc}``.
"""
from __future__ import annotations

import struct
from collections import Counter

SANITY = 0xFAB11BAF
VERSION = 29
TYPEDEF_SIZE = 88
METHOD_SIZE = 32
FIELD_SIZE = 12
PARAM_SIZE = 12
IMAGE_SIZE = 40
FIELD_DEFAULT_SIZE = 12

# Section index -> role, in header order (pairs of int32 after sanity + version).
SEC_STRING_LITERAL, SEC_STRING_LITERAL_DATA, SEC_STRING, SEC_EVENTS, SEC_PROPERTIES, \
    SEC_METHODS, SEC_PARAM_DEFAULTS, SEC_FIELD_DEFAULTS, SEC_DEFAULT_VALUE_DATA, \
    SEC_FIELD_MARSHALED_SIZES, SEC_PARAMETERS, SEC_FIELDS, SEC_GENERIC_PARAMETERS, \
    SEC_GENERIC_CONSTRAINTS, SEC_GENERIC_CONTAINERS, SEC_NESTED_TYPES, SEC_INTERFACES, \
    SEC_VTABLE_METHODS, SEC_INTERFACE_OFFSETS, SEC_TYPEDEFS, SEC_IMAGES = range(21)

# Il2CppTypeEnum values.
VOID, BOOLEAN, CHAR, I1, U1, I2, U2, I4, U4, I8, U8, R4, R8, STRING = range(1, 15)
PTR, VALUETYPE, CLASS, VAR, ARRAY, GENERICINST = 0x0F, 0x11, 0x12, 0x13, 0x14, 0x15
OBJECT, SZARRAY, MVAR = 0x1C, 0x1D, 0x1E

NAMES = {
    VOID: "void", BOOLEAN: "bool", CHAR: "char", I1: "sbyte", U1: "byte", I2: "short",
    U2: "ushort", I4: "int", U4: "uint", I8: "long", U8: "ulong", R4: "float", R8: "double",
    STRING: "string", 0x16: "TypedReference", 0x18: "IntPtr", 0x19: "UIntPtr",
    OBJECT: "object", 0x1B: "fnptr",
}
# byte width of the literal types stored as plain little-endian values.
PLAIN_SIZES = {BOOLEAN: 1, I1: 1, U1: 1, I2: 2, U2: 2, CHAR: 2, R4: 4, R8: 8, I8: 8, U8: 8}


class MetaError(Exception):
    """The files are not in the layout this reader understands."""


class PEImage:
    """Just enough of a PE64 image to turn a virtual address into a file offset."""

    def __init__(self, raw: bytes):
        self.raw = raw
        pe = struct.unpack_from("<I", raw, 0x3C)[0]
        if raw[pe:pe + 4] != b"PE\0\0":
            raise MetaError("not a PE file")
        nsec = struct.unpack_from("<H", raw, pe + 6)[0]
        opt_size = struct.unpack_from("<H", raw, pe + 20)[0]
        magic = struct.unpack_from("<H", raw, pe + 24)[0]
        if magic != 0x20B:
            raise MetaError("only PE64 images are supported (magic 0x%X)" % magic)
        self.image_base = struct.unpack_from("<Q", raw, pe + 24 + 24)[0]
        self.sections = []
        for i in range(nsec):
            o = pe + 24 + opt_size + i * 40
            name = raw[o:o + 8].rstrip(b"\0").decode("ascii", "replace")
            vsize, vaddr, rsize, raddr = struct.unpack_from("<4i", raw, o + 8)
            self.sections.append((name, vaddr, vsize, raddr, rsize))

    def va_to_off(self, va: int):
        """File offset for a virtual address, or None when it is outside the raw image."""
        rva = va - self.image_base
        if rva < 0:
            return None
        for _name, vaddr, _vsize, raddr, rsize in self.sections:
            if vaddr <= rva < vaddr + rsize:
                off = raddr + (rva - vaddr)
                return off if 0 <= off < len(self.raw) else None
        return None

    def pointer_sections(self):
        """(name, raw offset, raw size) of the sections that hold initialised pointers."""
        return [(n, raddr, rsize) for n, _va, _vs, raddr, rsize in self.sections
                if n in (".rdata", ".data")]


class Metadata:
    """All game types. Construct with the two files; everything else is a lookup."""

    def __init__(self, meta_path: str, dll_path: str | None = None):
        with open(meta_path, "rb") as f:
            self.data = f.read()
        sanity, version = struct.unpack_from("<Ii", self.data, 0)
        if sanity != SANITY or version != VERSION:
            raise MetaError("unexpected metadata header sanity=0x%08X version=%d" % (sanity, version))
        first = struct.unpack_from("<I", self.data, 8)[0]
        self.sections = [struct.unpack_from("<Ii", self.data, 8 + i * 8) for i in range((first - 8) // 8)]
        if len(self.sections) <= SEC_IMAGES:
            raise MetaError("only %d header sections" % len(self.sections))
        self.version = version
        self._parse()
        self.dll = None
        self._types_at = None
        self._type_count = 0
        self._va_to_index = None
        self.type_table_file_offset = None
        self.verified_definitions = 0
        if dll_path:
            self._load_type_table(dll_path)

    # -- metadata file -----------------------------------------------------
    def _parse(self):
        d = self.data
        self._str_off, str_size = self.sections[SEC_STRING]
        (self.methods_off, methods_size) = self.sections[SEC_METHODS]
        (self.fdv_off, fdv_size) = self.sections[SEC_FIELD_DEFAULTS]
        (self.pdv_off, _pdv_size) = self.sections[SEC_PARAM_DEFAULTS]
        (self.dv_data_off, _dv_size) = self.sections[SEC_DEFAULT_VALUE_DATA]
        (self.params_off, params_size) = self.sections[SEC_PARAMETERS]
        (self.fields_off, fields_size) = self.sections[SEC_FIELDS]
        (self.gc_off, _gc_size) = self.sections[SEC_GENERIC_CONTAINERS]
        (self.typedefs_off, typedefs_size) = self.sections[SEC_TYPEDEFS]
        (self.images_off, images_size) = self.sections[SEC_IMAGES]
        for name, size, unit in (("methods", methods_size, METHOD_SIZE), ("parameters", params_size, PARAM_SIZE),
                                 ("fields", fields_size, FIELD_SIZE), ("typeDefinitions", typedefs_size, TYPEDEF_SIZE),
                                 ("images", images_size, IMAGE_SIZE), ("fieldDefaultValues", fdv_size, FIELD_DEFAULT_SIZE)):
            if size % unit:
                raise MetaError("%s section size %d is not a multiple of %d" % (name, size, unit))
        self.n_typedefs = typedefs_size // TYPEDEF_SIZE
        self.n_fields = fields_size // FIELD_SIZE
        self.n_params = params_size // PARAM_SIZE
        self.n_methods = methods_size // METHOD_SIZE

        self._typedefs = []
        for n in range(self.n_typedefs):
            v = struct.unpack_from("<16i8H2I", d, self.typedefs_off + n * TYPEDEF_SIZE)
            self._typedefs.append({
                "index": n, "name": self.string(v[0]), "ns": self.string(v[1]),
                "byvalTypeIndex": v[2], "declaringTypeIndex": v[3], "parentIndex": v[4],
                "genericContainerIndex": v[6], "flags": v[7],
                "fieldStart": v[8], "methodStart": v[9],
                "method_count": v[16], "field_count": v[18], "token": v[25],
            })
        self._byval_of = [t["byvalTypeIndex"] for t in self._typedefs]
        self._full_names = None  # built once the Il2CppType table is available (nested types need it)

        self._images = []
        self._typedef_image = [-1] * self.n_typedefs
        for n in range(images_size // IMAGE_SIZE):
            name_i, asm, type_start, type_count = struct.unpack_from("<4i", d, self.images_off + n * IMAGE_SIZE)
            self._images.append({"name": self.string(name_i), "assemblyIndex": asm,
                                 "typeStart": type_start, "typeCount": type_count})
            for k in range(type_count):
                if 0 <= type_start + k < self.n_typedefs:
                    self._typedef_image[type_start + k] = n

        self._field_default = {}
        for i in range(fdv_size // FIELD_DEFAULT_SIZE):
            fi, ti, di = struct.unpack_from("<3i", d, self.fdv_off + i * FIELD_DEFAULT_SIZE)
            self._field_default.setdefault(fi, (ti, di))
        self._param_default = {}
        for i in range(self.sections[SEC_PARAM_DEFAULTS][1] // FIELD_DEFAULT_SIZE):
            pi, ti, di = struct.unpack_from("<3i", d, self.pdv_off + i * FIELD_DEFAULT_SIZE)
            self._param_default.setdefault(pi, (ti, di))

        # The assumed layouts are only accepted after every row has been checked.
        param_total = 0
        for i in range(self.n_fields):
            ni, _ti, tok = self.field(i)
            if not 0 <= ni < str_size or tok >> 24 != 0x04:
                raise MetaError("field %d does not fit {nameIndex, typeIndex, token}" % i)
        for i in range(self.n_params):
            ni, tok, _ti = self.param(i)
            if not 0 <= ni < str_size or tok >> 24 != 0x08:
                raise MetaError("parameter %d does not fit {nameIndex, token, typeIndex}" % i)
        for i in range(self.n_methods):
            m = self.method(i)
            if not 0 <= m["declaringType"] < self.n_typedefs or m["token"] >> 24 != 0x06:
                raise MetaError("method %d does not fit the 32-byte definition" % i)
            param_total += m["parameterCount"]
        if param_total != self.n_params:
            raise MetaError("method parameter counts sum to %d but there are %d parameters"
                            % (param_total, self.n_params))

    def string(self, idx: int) -> str:
        if idx < 0 or idx >= self.sections[SEC_STRING][1]:
            return ""
        end = self.data.index(b"\0", self._str_off + idx)
        return self.data[self._str_off + idx:end].decode("utf-8", "replace")

    def field(self, i: int):
        """(nameIndex, typeIndex, token) of field i."""
        return struct.unpack_from("<3i", self.data, self.fields_off + i * FIELD_SIZE)

    def param(self, i: int):
        """(nameIndex, token, typeIndex) of parameter i."""
        return struct.unpack_from("<3i", self.data, self.params_off + i * PARAM_SIZE)

    def method(self, i: int) -> dict:
        v = struct.unpack_from("<6i4H", self.data, self.methods_off + i * METHOD_SIZE)
        return {"index": i, "name": self.string(v[0]), "declaringType": v[1], "returnTypeIndex": v[2],
                "parameterStart": v[3], "genericContainerIndex": v[4], "token": v[5],
                "flags": v[6], "iflags": v[7], "slot": v[8], "parameterCount": v[9]}

    def typedef(self, i: int) -> dict:
        return self._typedefs[i]

    def image_of(self, type_index: int):
        img = self._typedef_image[type_index]
        return self._images[img]["name"] if img >= 0 else None

    def generic_argc(self, type_index: int) -> int:
        """Number of generic parameters of a type definition (0 when not generic)."""
        gc = self._typedefs[type_index]["genericContainerIndex"]
        if gc < 0 or (gc + 1) * 4 > self.sections[SEC_GENERIC_CONTAINERS][1]:
            return 0
        return struct.unpack_from("<i", self.data, self.gc_off + gc * 4 + 4)[0]

    def is_enum(self, type_index: int) -> bool:
        t = self._typedefs[type_index]
        return bool(t["field_count"]) and self.string(self.field(t["fieldStart"])[0]) == "value__"

    def fields_of(self, type_index: int):
        t = self._typedefs[type_index]
        out = []
        for k in range(t["field_count"]):
            i = t["fieldStart"] + k
            ni, ti, tok = self.field(i)
            out.append({"index": i, "name": self.string(ni), "typeIndex": ti, "token": tok})
        return out

    def methods_of(self, type_index: int):
        t = self._typedefs[type_index]
        return [self.method(t["methodStart"] + k) for k in range(t["method_count"])]

    # -- names -------------------------------------------------------------
    def _full_name_of(self, type_index: int, _depth: int = 0) -> str:
        """Namespace-qualified name; nested types are spelled Outer+Nested as C# reflection does."""
        t = self._typedefs[type_index]
        name = t["name"]
        outer = self.type_target(t["declaringTypeIndex"])  # a type index in metadata v29, not a definition index
        if outer is not None and outer != type_index and _depth < 32:
            name = self._full_name_of(outer, _depth + 1) + "+" + name
        return "%s.%s" % (t["ns"], name) if t["ns"] else name

    def full_name(self, type_index: int) -> str:
        if self._full_names is None:
            return self._full_name_of(type_index)
        return self._full_names[type_index]

    def find(self, full_name: str):
        """Type definition index of a full name such as 'BOX.GOP.ItemStruct', or None."""
        try:
            return self._full_names.index(full_name)
        except ValueError:
            return None

    def find_all(self, full_name: str) -> list:
        """Every definition with that full name (a few names are used by more than one type)."""
        return [i for i, n in enumerate(self._full_names) if n == full_name]

    # -- Il2CppType table in GameAssembly.dll ------------------------------
    def _load_type_table(self, dll_path: str):
        with open(dll_path, "rb") as f:
            self.dll = PEImage(f.read())
        raw = self.dll.raw
        base_by_votes = Counter()
        for _name, raddr, rsize in self.dll.pointer_sections():
            for off in range(raddr, raddr + rsize - 8, 8):
                va = struct.unpack_from("<Q", raw, off)[0]
                if va < self.dll.image_base or va >> 48:
                    continue
                q = self.dll.va_to_off(va)
                if q is None or q + 16 > len(raw):
                    continue
                data, bits = struct.unpack_from("<QI", raw, q)
                if (bits >> 16) & 0xFF in (VALUETYPE, CLASS) and data < self.n_typedefs:
                    base_by_votes[off - self._byval_of[data] * 8] += 1
        if not base_by_votes:
            raise MetaError("Il2CppType table not found in %s" % dll_path)
        base = base_by_votes.most_common(1)[0][0]
        # Core BCL types (System.Int32, System.String, ...) use the built-in primitive entry
        # instead of a VALUETYPE / CLASS entry; everything else must point back at its definition.
        good = sum(1 for t in self._typedefs if self._byval_matches(base, t))
        if good != self.n_typedefs:
            raise MetaError("Il2CppType table at file offset 0x%X explains %d of %d type definitions"
                            % (base, good, self.n_typedefs))
        self._types_at = base
        self.type_table_file_offset = base
        self.verified_definitions = good
        self.type_table_votes = base_by_votes[base]
        # The array is not preceded by its count here; take the run of valid entries.
        count = 0
        while self._raw_type(base, count) is not None and count < 1 << 20:
            count += 1
        self._type_count = count
        self._full_names = [self._full_name_of(t["index"]) for t in self._typedefs]

    def _byval_matches(self, base: int, t: dict) -> bool:
        r = self._raw_type(base, t["byvalTypeIndex"])
        if r is None:
            return False
        kind = (r[1] >> 16) & 0xFF
        return r[0] == t["index"] and kind in (VALUETYPE, CLASS, *NAMES)

    def _raw_type(self, base: int, index: int):
        if index < 0 or base + index * 8 + 8 > len(self.dll.raw):
            return None
        va = struct.unpack_from("<Q", self.dll.raw, base + index * 8)[0]
        if va < self.dll.image_base or va >> 48:
            return None
        q = self.dll.va_to_off(va)
        if q is None or q + 16 > len(self.dll.raw):
            return None
        return struct.unpack_from("<QI", self.dll.raw, q)

    def raw_type(self, index: int):
        """(data, bits) of Il2CppType[index], or None when the index is outside the table."""
        if index < 0 or index >= self._type_count:
            return None
        return self._raw_type(self._types_at, index)

    def type_kind(self, index: int):
        """The Il2CppTypeEnum byte of an Il2CppType index, or None."""
        raw = self.raw_type(index)
        return None if raw is None else (raw[1] >> 16) & 0xFF

    def type_target(self, index: int):
        """The type definition an Il2CppType refers to (class / struct / enum), else None."""
        raw = self.raw_type(index)
        if raw is None or (raw[1] >> 16) & 0xFF not in (VALUETYPE, CLASS):
            return None
        return raw[0] if raw[0] < self.n_typedefs else None

    def type_name(self, index: int, _depth: int = 0) -> str:
        """C#-style spelling of an Il2CppType index: 'int', 'uint[]', 'List<BOX.GOP.Item>'."""
        raw = self.raw_type(index)
        if raw is None:
            return "<type %d>" % index
        return self._name(*raw, _depth)

    def _name(self, data: int, bits: int, depth: int) -> str:
        if depth > 16:
            return "?"
        kind = (bits >> 16) & 0xFF
        if kind in (VALUETYPE, CLASS):
            base = self.full_name(data) if data < self.n_typedefs else "<typedef %d>" % data
        elif kind in NAMES:
            base = NAMES[kind]
        elif kind == PTR:
            base = self._pointee_name(data, depth) + "*"
        elif kind == SZARRAY:
            base = self._pointee_name(data, depth) + "[]"
        elif kind == ARRAY:  # Il2CppArrayType = { const Il2CppType* etype; uint8 rank; ... }
            aq = self.dll.va_to_off(data)
            base = self._pointee_name(struct.unpack_from("<Q", self.dll.raw, aq)[0], depth + 1)
            base += "[%s]" % "," * (struct.unpack_from("<B", self.dll.raw, aq + 8)[0] - 1)
        elif kind == GENERICINST:
            base = self._generic_name(data, depth)
        elif kind in (VAR, MVAR):  # data = (owner << 16) | index into the generic parameter table
            gi = data & 0xFFFF
            gp_off = self.sections[SEC_GENERIC_PARAMETERS][0]
            if gi < self.sections[SEC_GENERIC_PARAMETERS][1] // 8:
                base = self.string(struct.unpack_from("<i", self.data, gp_off + gi * 8)[0])
            else:
                base = "?"
        elif kind == 0x1B:
            base = "fnptr"
        else:
            base = "<kind 0x%X>" % kind
        return base + ("&" if (bits >> 29) & 1 else "")

    def _index_of_va(self, va: int) -> int:
        if self._va_to_index is None:
            self._va_to_index = {}
            raw = self.dll.raw
            for i in range(self._type_count):
                self._va_to_index.setdefault(struct.unpack_from("<Q", raw, self._types_at + i * 8)[0], i)
        return self._va_to_index.get(va, -1)

    def _pointee_name(self, va: int, depth: int) -> str:
        i = self._index_of_va(va)
        return self._name(*self._raw_type(self._types_at, i), depth + 1) if i >= 0 else "<type ?>"

    def _generic_name(self, va: int, depth: int) -> str:
        raw = self.dll.raw
        gq = self.dll.va_to_off(va)
        if gq is None or gq + 24 > len(raw):
            return "<generic ?>"
        handle, class_inst, _method_inst = struct.unpack_from("<QQQ", raw, gq)
        hq = self.dll.va_to_off(handle)
        if hq is None:
            return "<generic ?>"
        definition = struct.unpack_from("<Q", raw, hq)[0]  # first word of the native definition
        if definition >= self.n_typedefs:
            return "<generic ?>"
        args = []
        iq = self.dll.va_to_off(class_inst) if class_inst else None
        if iq is not None and iq + 16 <= len(raw):
            argc = struct.unpack_from("<I", raw, iq)[0]
            argv = self.dll.va_to_off(struct.unpack_from("<Q", raw, iq + 8)[0])
            for k in range(min(argc, 32)):
                arg_va = struct.unpack_from("<Q", raw, argv + k * 8)[0]
                self._index_of_va(arg_va)
                args.append(self.type_name(self._va_to_index.get(arg_va, -1), depth + 1))
        name = self.full_name(definition)
        cut = name.rfind("`")
        if cut > 0 and name[cut + 1:].isdigit():
            name = name[:cut]
        return "%s<%s>" % (name, ", ".join(args))

    # -- literal values ----------------------------------------------------
    def field_default(self, field_index: int):
        """(value, typeIndex) of a const / literal field, or None when it has no default.

        How this build stores literals (worked out from the data and checked against the
        BCL: ``int.MaxValue``, ``short.MaxValue``, ``DateTime.MaxTicks``, ...):

        * 1-, 2- and 8-byte integers, chars and floats are plain little-endian values.
        * 32-bit integers are compressed: 7 bits in one byte, 14 in two, 29 in four,
          ``0xF0`` + 4 raw bytes for anything larger, plus the single bytes ``0xFE`` /
          ``0xFF`` standing for ``0xFFFFFFFE`` / ``0xFFFFFFFF``. ``int`` is stored
          sign-rotated (sign in bit 0), ``uint`` is not.
        * strings are a compressed (sign-rotated) byte length followed by UTF-8.

        Value is None when the type has no plain form (object, decimal, ...).
        """
        hit = self._field_default.get(field_index)
        if hit is None or self.dll is None:
            return None
        return (self.literal_value(*hit), hit[0])

    def literal_value(self, type_index: int, data_index: int):
        """The value of one literal: (typeIndex, dataIndex) -> python value or None."""
        kind = self.type_kind(type_index)
        if kind in (VALUETYPE, CLASS):
            target = self.type_target(type_index)
            if target is None or not self.is_enum(target):
                return None
            kind = self.type_kind(self.field(self._typedefs[target]["fieldStart"])[1])  # underlying type
        off = self.dv_data_off + data_index
        d = self.data
        if kind == STRING:
            return self._literal_string(data_index)
        if kind in (R4, R8):
            return struct.unpack_from("<f" if kind == R4 else "<d", d, off)[0]
        if kind == CHAR:
            return chr(struct.unpack_from("<H", d, off)[0])
        if kind in (I4, U4):
            value, _size = self.compressed_int32(data_index)
            if kind == I4:
                value = -(1 << 31) if value == 0xFFFFFFFF else ((value >> 1) ^ -(value & 1))
            return value
        if kind in (I8, U8):
            return struct.unpack_from("<q" if kind == I8 else "<Q", d, off)[0]
        if kind == BOOLEAN:
            return d[off] != 0
        if kind in (I1, U1, I2, U2):
            return struct.unpack_from({I1: "<b", U1: "<B", I2: "<h", U2: "<H"}[kind], d, off)[0]
        return None

    def literal_size(self, type_index: int, data_index: int) -> int:
        """Bytes the literal at (typeIndex, dataIndex) occupies in the default value data."""
        kind = self.type_kind(type_index)
        if kind in (VALUETYPE, CLASS):
            target = self.type_target(type_index)
            if target is None or not self.is_enum(target):
                return 0
            kind = self.type_kind(self.field(self._typedefs[target]["fieldStart"])[1])
        if kind == STRING:
            return self.compressed_int32(data_index)[1] + len((self._literal_string(data_index) or "").encode("utf-8"))
        if kind in (I4, U4):
            return self.compressed_int32(data_index)[1]
        return PLAIN_SIZES.get(kind, 0)

    def compressed_int32(self, data_index: int):
        """IL2CPP compressed 32-bit integer: (raw 32-bit value, bytes consumed)."""
        off = self.dv_data_off + data_index
        d = self.data
        b0 = d[off]
        if b0 < 0x80:
            return b0, 1
        if b0 & 0xC0 == 0x80:
            return ((b0 & 0x3F) << 8) | d[off + 1], 2
        if b0 & 0xE0 == 0xC0:
            return ((b0 & 0x1F) << 24) | (d[off + 1] << 16) | (d[off + 2] << 8) | d[off + 3], 4
        if b0 == 0xF0:
            return struct.unpack_from("<I", d, off + 1)[0], 5
        return (0xFFFFFFFE if b0 == 0xFE else 0xFFFFFFFF), 1  # the two 1-byte sentinels

    def _literal_string(self, data_index: int) -> str | None:
        """A const string: compressed (sign-rotated) byte length followed by UTF-8 bytes."""
        length, size = self.compressed_int32(data_index)
        if length == 0xFFFFFFFF:
            return None
        start = self.dv_data_off + data_index + size
        if start + (length >> 1) > len(self.data):
            return None
        return self.data[start:start + (length >> 1)].decode("utf-8", "replace")

    def enum_members(self, type_index: int):
        """[(name, value)] of an enum type in declaration order; value is None when unreadable."""
        out = []
        for f in self.fields_of(type_index):
            if f["name"] == "value__":
                continue
            dv = self.field_default(f["index"])
            out.append((f["name"], None if dv is None else dv[0]))
        return out
