#pragma once

#include <cctype>
#include <cstdlib>
#include <fstream>
#include <iterator>
#include <map>
#include <stdexcept>
#include <string>
#include <utility>
#include <variant>
#include <vector>

namespace tinyjson {

class Value {
public:
    using Array = std::vector<Value>;
    using Object = std::map<std::string, Value>;
    using Storage = std::variant<std::nullptr_t, bool, double, std::string, Array, Object>;

    Value() = default;

    template <typename T>
    explicit Value(T value) : storage_(std::move(value)) {}

    [[nodiscard]] const Value& operator[](const std::string& key) const {
        static const Value null;
        const auto* object = std::get_if<Object>(&storage_);
        if (object == nullptr) {
            return null;
        }
        const auto found = object->find(key);
        return found != object->end() ? found->second : null;
    }

    [[nodiscard]] const Value& operator[](std::size_t index) const {
        return std::get<Array>(storage_).at(index);
    }

    [[nodiscard]] const Array& array() const {
        return std::get<Array>(storage_);
    }

    [[nodiscard]] double number(double fallback = 0.0) const {
        const auto* value = std::get_if<double>(&storage_);
        return value != nullptr ? *value : fallback;
    }

    [[nodiscard]] std::string string(std::string fallback = {}) const {
        const auto* value = std::get_if<std::string>(&storage_);
        return value != nullptr ? *value : std::move(fallback);
    }

private:
    Storage storage_ = nullptr;
};

class Parser {
public:
    [[nodiscard]] Value file(const std::string& path) {
        std::ifstream input(path, std::ios::binary);
        if (!input) {
            throw std::runtime_error("cannot open " + path);
        }

        source_.assign(std::istreambuf_iterator<char>(input), {});
        cursor_ = source_.data();
        end_ = cursor_ + source_.size();

        Value result = parseValue();
        skipWhitespace();
        if (cursor_ != end_) {
            fail("trailing JSON data");
        }
        return result;
    }

private:
    void skipWhitespace() {
        while (cursor_ < end_ && std::isspace(static_cast<unsigned char>(*cursor_))) {
            ++cursor_;
        }
    }

    bool consume(char expected) {
        skipWhitespace();
        if (cursor_ < end_ && *cursor_ == expected) {
            ++cursor_;
            return true;
        }
        return false;
    }

    [[noreturn]] static void fail(const char* message) {
        throw std::runtime_error(message);
    }

    std::string parseString() {
        if (!consume('"')) {
            fail("expected JSON string");
        }

        std::string result;
        while (cursor_ < end_) {
            char character = *cursor_++;
            if (character == '"') {
                return result;
            }
            if (character != '\\') {
                result += character;
                continue;
            }
            if (cursor_ == end_) {
                fail("bad JSON escape");
            }

            character = *cursor_++;
            switch (character) {
                case '"':
                case '\\':
                case '/':
                    result += character;
                    break;
                case 'b': result += '\b'; break;
                case 'f': result += '\f'; break;
                case 'n': result += '\n'; break;
                case 'r': result += '\r'; break;
                case 't': result += '\t'; break;
                case 'u': appendUnicodeEscape(result); break;
                default: fail("unknown JSON escape");
            }
        }
        fail("unterminated JSON string");
    }

    void appendUnicodeEscape(std::string& output) {
        unsigned int codepoint = 0;
        for (int digit = 0; digit < 4; ++digit) {
            if (cursor_ == end_) {
                fail("bad unicode escape");
            }
            const char hex = *cursor_++;
            codepoint *= 16;
            if (hex >= '0' && hex <= '9') {
                codepoint += static_cast<unsigned int>(hex - '0');
            } else if (hex >= 'a' && hex <= 'f') {
                codepoint += static_cast<unsigned int>(hex - 'a' + 10);
            } else if (hex >= 'A' && hex <= 'F') {
                codepoint += static_cast<unsigned int>(hex - 'A' + 10);
            } else {
                fail("bad unicode escape");
            }
        }

        if (codepoint < 0x80) {
            output += static_cast<char>(codepoint);
        } else if (codepoint < 0x800) {
            output += static_cast<char>(0xC0 | (codepoint >> 6));
            output += static_cast<char>(0x80 | (codepoint & 0x3F));
        } else {
            output += static_cast<char>(0xE0 | (codepoint >> 12));
            output += static_cast<char>(0x80 | ((codepoint >> 6) & 0x3F));
            output += static_cast<char>(0x80 | (codepoint & 0x3F));
        }
    }

    Value parseValue() {
        skipWhitespace();
        if (cursor_ == end_) {
            fail("unexpected end of JSON");
        }
        if (*cursor_ == '{') {
            return parseObject();
        }
        if (*cursor_ == '[') {
            return parseArray();
        }
        if (*cursor_ == '"') {
            return Value(parseString());
        }
        if (consumeLiteral("true")) {
            return Value(true);
        }
        if (consumeLiteral("false")) {
            return Value(false);
        }
        if (consumeLiteral("null")) {
            return Value(nullptr);
        }

        char* numberEnd = nullptr;
        const double number = std::strtod(cursor_, &numberEnd);
        if (numberEnd == cursor_) {
            fail("expected JSON value");
        }
        cursor_ = numberEnd;
        return Value(number);
    }

    Value parseObject() {
        ++cursor_;
        Object object;
        if (consume('}')) {
            return Value(std::move(object));
        }
        do {
            std::string key = parseString();
            if (!consume(':')) {
                fail("expected colon");
            }
            object.emplace(std::move(key), parseValue());
        } while (consume(','));
        if (!consume('}')) {
            fail("expected object end");
        }
        return Value(std::move(object));
    }

    Value parseArray() {
        ++cursor_;
        Array array;
        if (consume(']')) {
            return Value(std::move(array));
        }
        do {
            array.push_back(parseValue());
        } while (consume(','));
        if (!consume(']')) {
            fail("expected array end");
        }
        return Value(std::move(array));
    }

    bool consumeLiteral(const char* literal) {
        const char* start = cursor_;
        while (*literal != '\0' && cursor_ < end_ && *cursor_ == *literal) {
            ++cursor_;
            ++literal;
        }
        if (*literal == '\0') {
            return true;
        }
        cursor_ = start;
        return false;
    }

    using Array = Value::Array;
    using Object = Value::Object;

    std::string source_;
    const char* cursor_ = nullptr;
    const char* end_ = nullptr;
};

}  // namespace tinyjson
